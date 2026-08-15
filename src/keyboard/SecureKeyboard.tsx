import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { Dimensions, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  ArrowBigUp,
  CornerDownLeft,
  Delete,
  Globe,
  type LucideIcon,
} from '../components/icons/lucide';
import { colors, DARK_CANVAS, radius, space, typography } from '../constants/theme';
import { safeImpactAsync } from './safeHaptics';

const KEY_ICON_SIZE = 20;
const KEY_ICON_STROKE = 2.25;
const KEY_GAP = 5;
/** Tighter vertical rhythm for a shorter board (~250–260dp). */
const ROW_GAP = 4;
const KEY_TARGET_HEIGHT = 47;
/** Expand touch without visually closing the gap between keys. */
const KEY_HIT_SLOP = { top: 8, bottom: 8, left: 6, right: 6 } as const;
/** Gboard-like charcoal key face */
const KEY_FACE = '#2A2A2E';
const KEY_FACE_PRESSED = '#3A3A40';
const KEY_FACE_ACTIVE = '#3D3D44';
const SECONDARY_COLOR = 'rgba(255, 255, 255, 0.38)';

type GlyphKey = { primary: string; secondary?: string };

/** Row 1 — always-visible number strip (letters mode). */
const ROW_NUMBERS: readonly GlyphKey[] = [
  { primary: '1' },
  { primary: '2' },
  { primary: '3' },
  { primary: '4' },
  { primary: '5' },
  { primary: '6' },
  { primary: '7' },
  { primary: '8' },
  { primary: '9' },
  { primary: '0' },
];

/** FR-CA QWERTY + Gboard-style secondary glyphs (math / punctuation). */
const ROW_QWERTY: readonly GlyphKey[] = [
  { primary: 'Q', secondary: '+' },
  { primary: 'W', secondary: '×' },
  { primary: 'E', secondary: '÷' },
  { primary: 'R', secondary: '=' },
  { primary: 'T', secondary: '/' },
  { primary: 'Y', secondary: '_' },
  { primary: 'U', secondary: '<' },
  { primary: 'I', secondary: '>' },
  { primary: 'O', secondary: '[' },
  { primary: 'P', secondary: ']' },
];

const ROW_HOME: readonly GlyphKey[] = [
  { primary: 'A', secondary: '!' },
  { primary: 'S', secondary: '@' },
  { primary: 'D', secondary: '#' },
  { primary: 'F', secondary: '$' },
  { primary: 'G', secondary: '%' },
  { primary: 'H', secondary: '&' },
  { primary: 'J', secondary: '*' },
  { primary: 'K', secondary: '(' },
  { primary: 'L', secondary: ')' },
];

const ROW_BOTTOM_LETTERS: readonly GlyphKey[] = [
  { primary: 'Z', secondary: '-' },
  { primary: 'X', secondary: "'" },
  { primary: 'C', secondary: '"' },
  { primary: 'V', secondary: ':' },
  { primary: 'B', secondary: ';' },
  { primary: 'N', secondary: ',' },
  { primary: 'M', secondary: '?' },
];

/** Full symbols page (`!#1` mode). */
const SYMBOL_ROW_1: readonly GlyphKey[] = ROW_NUMBERS;
const SYMBOL_ROW_2: readonly GlyphKey[] = [
  { primary: '@' },
  { primary: '#' },
  { primary: '$' },
  { primary: '%' },
  { primary: '&' },
  { primary: '-' },
  { primary: '+' },
  { primary: '(' },
  { primary: ')' },
  { primary: '/' },
];
const SYMBOL_ROW_3: readonly GlyphKey[] = [
  { primary: '*' },
  { primary: '"' },
  { primary: "'" },
  { primary: ':' },
  { primary: ';' },
  { primary: '!' },
  { primary: '?' },
  { primary: '_' },
  { primary: '\\' },
];
const SYMBOL_ROW_4_INNER: readonly GlyphKey[] = [
  { primary: '~' },
  { primary: '`' },
  { primary: '|' },
  { primary: '•' },
  { primary: '√' },
  { primary: 'π' },
  { primary: '÷' },
];

function KeyIcon({ Icon, filled = true }: { Icon: LucideIcon; filled?: boolean }) {
  return (
    <Icon
      size={KEY_ICON_SIZE}
      strokeWidth={KEY_ICON_STROKE}
      color={colors.text}
      fill={filled ? colors.text : 'transparent'}
    />
  );
}

/** True when the next typed letter should be auto-capitalized (sentence case). */
export function shouldSentenceCapitalize(text: string): boolean {
  if (text.length === 0) {
    return true;
  }
  return /[.!?]\s$/.test(text);
}

/** Compact Gboard height for 5 rows (~250–260dp keys area). */
function keyboardHeightDp(): number {
  const { width, height } = Dimensions.get('window');
  const shorter = Math.min(width, height);
  return Math.round(Math.min(262, Math.max(248, shorter * 0.4)));
}

export type SecureKeyboardProps = {
  onKey: (key: string) => void;
  onBackspace: () => void;
  disabled?: boolean;
  /** Edge-to-edge layout (Telegram composer). */
  fullBleed?: boolean;
  /** Current field value — drives sentence-case auto-capitalize. */
  fieldValue?: string;
  /**
   * Enter / return: submit when provided (composer send).
   * Otherwise inserts newline if `multiline`, else no-op.
   */
  onSubmit?: () => void;
  /** Allow Enter to insert `\n` when `onSubmit` is absent. */
  multiline?: boolean;
  /** Optional globe / language key (no-op by default). */
  onGlobePress?: () => void;
};

type KeyButtonProps = {
  label?: string;
  secondary?: string;
  icon?: LucideIcon;
  iconFilled?: boolean;
  onPressIn: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  height: number;
  style?: object | object[];
  labelStyle?: object | object[];
  active?: boolean;
  accessibilityLabel?: string;
};

function KeyButton({
  label,
  secondary,
  icon: Icon,
  iconFilled = true,
  onPressIn,
  onLongPress,
  disabled,
  height,
  style,
  labelStyle,
  active,
  accessibilityLabel,
}: KeyButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      hitSlop={KEY_HIT_SLOP}
      unstable_pressDelay={0}
      style={({ pressed }) => [
        styles.key,
        { height },
        style,
        active && styles.keyActive,
        pressed && styles.keyPressed,
      ]}
      onPressIn={() => {
        if (disabled) {
          return;
        }
        try {
          onPressIn();
        } catch {
          // ignore — never remount from key handler
        }
        safeImpactAsync();
      }}
      onLongPress={
        onLongPress && !disabled
          ? () => {
              try {
                onLongPress();
              } catch {
                // ignore
              }
              safeImpactAsync();
            }
          : undefined
      }
      delayLongPress={380}
      disabled={disabled}
      pointerEvents={disabled ? 'none' : 'auto'}
    >
      {secondary ? <Text style={styles.secondary} pointerEvents="none">{secondary}</Text> : null}
      {Icon ? (
        <View pointerEvents="none" style={styles.iconWrap}>
          <KeyIcon Icon={Icon} filled={iconFilled} />
        </View>
      ) : (
        <Text style={[styles.keyLabel, labelStyle]} pointerEvents="none">
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function SecureKeyboard({
  onKey,
  onBackspace,
  disabled,
  fullBleed,
  fieldValue = '',
  onSubmit,
  multiline = false,
  onGlobePress,
}: SecureKeyboardProps) {
  const [symbols, setSymbols] = useState(false);
  const [shiftManual, setShiftManual] = useState(false);
  const boardHeight = useMemo(() => keyboardHeightDp(), []);
  const screenWidth = useMemo(() => Dimensions.get('window').width, []);
  const keyHeight = useMemo(() => {
    const verticalChrome = (fullBleed ? space.xs : 6) * 2 + ROW_GAP * 4;
    const computed = Math.floor((boardHeight - verticalChrome) / 5);
    return Math.min(48, Math.max(46, computed || KEY_TARGET_HEIGHT));
  }, [boardHeight, fullBleed]);

  const autoShift = !symbols && shouldSentenceCapitalize(fieldValue);
  const shiftActive = !symbols && (shiftManual || autoShift);

  const onKeyRef = useRef(onKey);
  const onBackspaceRef = useRef(onBackspace);
  const onSubmitRef = useRef(onSubmit);
  const onGlobeRef = useRef(onGlobePress);
  const shiftActiveRef = useRef(shiftActive);
  const shiftManualRef = useRef(shiftManual);
  const multilineRef = useRef(multiline);

  onKeyRef.current = onKey;
  onBackspaceRef.current = onBackspace;
  onSubmitRef.current = onSubmit;
  onGlobeRef.current = onGlobePress;
  shiftActiveRef.current = shiftActive;
  shiftManualRef.current = shiftManual;
  multilineRef.current = multiline;

  const handleLetter = useCallback((key: string) => {
    onKeyRef.current(shiftActiveRef.current ? key : key.toLowerCase());
    if (shiftManualRef.current) {
      setShiftManual(false);
    }
  }, []);

  const handlePlainKey = useCallback((key: string) => {
    onKeyRef.current(key);
  }, []);

  const handleEnter = useCallback(() => {
    if (onSubmitRef.current) {
      onSubmitRef.current();
      return;
    }
    if (multilineRef.current) {
      onKeyRef.current('\n');
    }
  }, []);

  const handleBackspace = useCallback(() => {
    onBackspaceRef.current();
  }, []);

  const handleGlobe = useCallback(() => {
    onGlobeRef.current?.();
  }, []);

  const toggleShift = useCallback(() => {
    setShiftManual((value) => !value);
  }, []);

  const toggleSymbols = useCallback(() => {
    setSymbols((value) => {
      if (value) {
        setShiftManual(false);
      }
      return !value;
    });
  }, []);

  const renderGlyphRow = (
    row: readonly GlyphKey[],
    rowKey: string,
    opts?: { indented?: boolean; letterCase?: boolean },
  ): ReactNode => (
    <View
      key={rowKey}
      style={[
        styles.row,
        fullBleed && styles.rowFullBleed,
        opts?.indented && styles.rowIndented,
      ]}
    >
      {row.map((glyph) => (
        <KeyButton
          key={`${rowKey}-${glyph.primary}`}
          label={glyph.primary}
          secondary={glyph.secondary}
          height={keyHeight}
          disabled={disabled}
          onPressIn={() => {
            if (opts?.letterCase) {
              handleLetter(glyph.primary);
              return;
            }
            handlePlainKey(glyph.primary);
          }}
          onLongPress={
            glyph.secondary
              ? () => {
                  handlePlainKey(glyph.secondary!);
                }
              : undefined
          }
        />
      ))}
    </View>
  );

  const lettersBoard = (
    <>
      {renderGlyphRow(ROW_NUMBERS, 'numbers')}
      {renderGlyphRow(ROW_QWERTY, 'qwerty', { letterCase: true })}
      {renderGlyphRow(ROW_HOME, 'home', { letterCase: true, indented: true })}
      <View style={[styles.row, fullBleed && styles.rowFullBleed]}>
        <KeyButton
          icon={ArrowBigUp}
          iconFilled={shiftActive}
          height={keyHeight}
          disabled={disabled}
          active={shiftActive}
          style={styles.wideAction}
          accessibilityLabel="Majuscule"
          onPressIn={toggleShift}
        />
        {ROW_BOTTOM_LETTERS.map((glyph) => (
          <KeyButton
            key={`bottom-${glyph.primary}`}
            label={glyph.primary}
            secondary={glyph.secondary}
            height={keyHeight}
            disabled={disabled}
            onPressIn={() => handleLetter(glyph.primary)}
            onLongPress={
              glyph.secondary
                ? () => {
                    handlePlainKey(glyph.secondary!);
                  }
                : undefined
            }
          />
        ))}
        <KeyButton
          icon={Delete}
          height={keyHeight}
          disabled={disabled}
          style={styles.wideAction}
          accessibilityLabel="Retour arrière"
          onPressIn={handleBackspace}
        />
      </View>
    </>
  );

  const symbolsBoard = (
    <>
      {renderGlyphRow(SYMBOL_ROW_1, 'sym-0')}
      {renderGlyphRow(SYMBOL_ROW_2, 'sym-1')}
      {renderGlyphRow(SYMBOL_ROW_3, 'sym-2', { indented: true })}
      <View style={[styles.row, fullBleed && styles.rowFullBleed]}>
        <KeyButton
          label={'=\\<'}
          height={keyHeight}
          disabled={disabled}
          style={styles.wideAction}
          labelStyle={styles.modeLabel}
          accessibilityLabel="Autres symboles"
          onPressIn={() => handlePlainKey('=')}
        />
        {SYMBOL_ROW_4_INNER.map((glyph) => (
          <KeyButton
            key={`sym-extra-${glyph.primary}`}
            label={glyph.primary}
            height={keyHeight}
            disabled={disabled}
            onPressIn={() => handlePlainKey(glyph.primary)}
          />
        ))}
        <KeyButton
          icon={Delete}
          height={keyHeight}
          disabled={disabled}
          style={styles.wideAction}
          accessibilityLabel="Retour arrière"
          onPressIn={handleBackspace}
        />
      </View>
    </>
  );

  return (
    <View
      style={[
        styles.root,
        fullBleed && styles.rootFullBleed,
        fullBleed && { width: screenWidth },
        { height: boardHeight },
      ]}
      pointerEvents={disabled ? 'none' : 'box-none'}
    >
      {symbols ? symbolsBoard : lettersBoard}
      <View
        style={[styles.row, styles.bottomRow, fullBleed && styles.rowFullBleed]}
        pointerEvents="box-none"
      >
        <KeyButton
          label={symbols ? 'ABC' : '!#1'}
          height={keyHeight}
          disabled={disabled}
          style={styles.modeKey}
          labelStyle={styles.modeLabel}
          accessibilityLabel={symbols ? 'Lettres' : 'Symboles'}
          onPressIn={toggleSymbols}
        />
        <KeyButton
          icon={Globe}
          iconFilled={false}
          height={keyHeight}
          disabled={disabled}
          style={styles.globeKey}
          accessibilityLabel="Langue"
          onPressIn={handleGlobe}
        />
        <KeyButton
          label="Français (CA)"
          height={keyHeight}
          disabled={disabled}
          style={styles.spaceKey}
          labelStyle={styles.spaceLabel}
          accessibilityLabel="Espace"
          onPressIn={() => handlePlainKey(' ')}
        />
        <KeyButton
          label="."
          height={keyHeight}
          disabled={disabled}
          style={styles.periodKey}
          onPressIn={() => handlePlainKey('.')}
        />
        <KeyButton
          icon={CornerDownLeft}
          iconFilled={false}
          height={keyHeight}
          disabled={disabled}
          style={styles.enterKey}
          accessibilityLabel="Entrée"
          onPressIn={handleEnter}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: DARK_CANVAS,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    paddingVertical: 6,
    paddingHorizontal: 6,
    gap: ROW_GAP,
    justifyContent: 'space-between',
  },
  rootFullBleed: {
    alignSelf: 'stretch',
    borderRadius: 0,
    borderLeftWidth: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderTopWidth: 0,
    paddingHorizontal: 6,
    paddingVertical: space.xs,
    backgroundColor: DARK_CANVAS,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: KEY_GAP,
    flex: 1,
  },
  rowFullBleed: {
    width: '100%',
  },
  rowIndented: {
    paddingHorizontal: '4.5%',
  },
  bottomRow: {
    width: '100%',
  },
  key: {
    flexGrow: 1,
    flexBasis: 0,
    minWidth: 26,
    borderRadius: 7,
    backgroundColor: KEY_FACE,
    borderWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  keyPressed: {
    backgroundColor: KEY_FACE_PRESSED,
    opacity: 0.88,
    transform: [{ scale: 0.97 }],
  },
  keyActive: {
    backgroundColor: KEY_FACE_ACTIVE,
  },
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyLabel: {
    color: colors.text,
    fontSize: 17,
    fontFamily: typography.fontFamilyBold,
    fontWeight: '700',
  },
  secondary: {
    position: 'absolute',
    top: 2,
    right: 4,
    color: SECONDARY_COLOR,
    fontSize: 8,
    fontFamily: typography.fontFamilyMedium,
    lineHeight: 10,
  },
  wideAction: {
    flexGrow: 1.55,
    flexShrink: 0,
    flexBasis: 0,
    minWidth: 42,
    backgroundColor: KEY_FACE,
  },
  modeKey: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 0,
    width: 48,
    minWidth: 48,
    backgroundColor: KEY_FACE,
  },
  modeLabel: {
    fontSize: 13,
    fontFamily: typography.fontFamilySemi,
  },
  globeKey: {
    flexGrow: 0,
    flexShrink: 0,
    width: 40,
    minWidth: 40,
    backgroundColor: KEY_FACE,
  },
  spaceKey: {
    flexGrow: 4.2,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 96,
    backgroundColor: KEY_FACE,
  },
  spaceLabel: {
    fontSize: 13,
    fontFamily: typography.fontFamilyMedium,
    color: colors.text,
    fontWeight: '500',
  },
  periodKey: {
    flexGrow: 0,
    flexShrink: 0,
    width: 36,
    minWidth: 36,
    backgroundColor: KEY_FACE,
  },
  enterKey: {
    flexGrow: 0,
    flexShrink: 0,
    width: 52,
    minWidth: 52,
    backgroundColor: KEY_FACE,
  },
});
