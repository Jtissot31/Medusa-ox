import type { ForwardRefExoticComponent } from 'react';
import type { SvgProps } from 'react-native-svg';

/**
 * Deep Lucide imports — avoids Metro resolving the full barrel
 * (`lucide-react-native` re-exports 3500+ icons and breaks dev bundling).
 */
export { default as Mic } from 'lucide-react-native/icons/mic';
export { default as MicOff } from 'lucide-react-native/icons/mic-off';
export { default as Phone } from 'lucide-react-native/icons/phone';
export { default as PhoneOff } from 'lucide-react-native/icons/phone-off';
export { default as Shield } from 'lucide-react-native/icons/shield';
export { default as Volume2 } from 'lucide-react-native/icons/volume-2';
export { default as ArrowBigUp } from 'lucide-react-native/icons/arrow-big-up';
export { default as Camera } from 'lucide-react-native/icons/camera';
export { default as Check } from 'lucide-react-native/icons/check';
export { default as CheckCheck } from 'lucide-react-native/icons/check-check';
export { default as ChevronLeft } from 'lucide-react-native/icons/chevron-left';
export { default as CornerDownLeft } from 'lucide-react-native/icons/corner-down-left';
export { default as Crop } from 'lucide-react-native/icons/crop';
export { default as Delete } from 'lucide-react-native/icons/delete';
export { default as EyeOff } from 'lucide-react-native/icons/eye-off';
export { default as ChevronRight } from 'lucide-react-native/icons/chevron-right';
export { default as ChevronDown } from 'lucide-react-native/icons/chevron-down';
export { default as Globe } from 'lucide-react-native/icons/globe';
export { default as FileText } from 'lucide-react-native/icons/file-text';
export { default as Folder } from 'lucide-react-native/icons/folder';
export { default as FolderPlus } from 'lucide-react-native/icons/folder-plus';
export { default as FolderUp } from 'lucide-react-native/icons/folder-up';
export { default as Image } from 'lucide-react-native/icons/image';
export { default as Inbox } from 'lucide-react-native/icons/inbox';
export { default as Lock } from 'lucide-react-native/icons/lock';
export { default as Mail } from 'lucide-react-native/icons/mail';
export { default as MessageCircle } from 'lucide-react-native/icons/message-circle';
export { default as MoreVertical } from 'lucide-react-native/icons/ellipsis-vertical';
export { default as Paperclip } from 'lucide-react-native/icons/paperclip';
export { default as PenLine } from 'lucide-react-native/icons/pen-line';
export { default as Plus } from 'lucide-react-native/icons/plus';
export { default as Minus } from 'lucide-react-native/icons/minus';
export { default as Play } from 'lucide-react-native/icons/play';
export { default as QrCode } from 'lucide-react-native/icons/qr-code';
export { default as ScanLine } from 'lucide-react-native/icons/scan-line';
export { default as RefreshCw } from 'lucide-react-native/icons/refresh-cw';
export { default as RotateCw } from 'lucide-react-native/icons/rotate-cw';
export { default as Search } from 'lucide-react-native/icons/search';
export { default as Send } from 'lucide-react-native/icons/send';
export { default as Settings } from 'lucide-react-native/icons/settings';
export { default as Share2 } from 'lucide-react-native/icons/share-2';
export { default as Smile } from 'lucide-react-native/icons/face-slightly-smiling';
export { default as Sparkles } from 'lucide-react-native/icons/sparkles';
export { default as Trash } from 'lucide-react-native/icons/trash-2';
export { default as User } from 'lucide-react-native/icons/user';
export { default as Contact } from 'lucide-react-native/icons/contact';
export { default as Copy } from 'lucide-react-native/icons/copy';
export { default as UserPlus } from 'lucide-react-native/icons/user-plus';
export { default as Users } from 'lucide-react-native/icons/users';
export { default as ShieldCheck } from 'lucide-react-native/icons/shield-check';
export { default as Radio } from 'lucide-react-native/icons/radio';
export { default as KeyRound } from 'lucide-react-native/icons/key-round';
export { default as Keyboard } from 'lucide-react-native/icons/keyboard';
export { default as Layers } from 'lucide-react-native/icons/layers';
export { default as BadgeCheck } from 'lucide-react-native/icons/badge-check';
export { default as Database } from 'lucide-react-native/icons/database';
export { default as Video } from 'lucide-react-native/icons/video';
export { default as X } from 'lucide-react-native/icons/x';
export { default as BookOpen } from 'lucide-react-native/icons/book-open';
export { default as TriangleAlert } from 'lucide-react-native/icons/triangle-alert';
export { default as Ban } from 'lucide-react-native/icons/ban';
export { default as Eye } from 'lucide-react-native/icons/eye';
export { default as Route } from 'lucide-react-native/icons/route';
export { default as ShieldAlert } from 'lucide-react-native/icons/shield-alert';
export { default as Timer } from 'lucide-react-native/icons/timer';
export { default as BellOff } from 'lucide-react-native/icons/bell-off';
export { default as Smartphone } from 'lucide-react-native/icons/smartphone';
export { default as WifiOff } from 'lucide-react-native/icons/wifi-off';
export { default as Ghost } from 'lucide-react-native/icons/ghost';
export { default as Hourglass } from 'lucide-react-native/icons/hourglass';

/** Local type — do not import from `lucide-react-native` (pulls the full icon barrel). */
export type LucideIcon = ForwardRefExoticComponent<
  SvgProps & { size?: string | number; absoluteStrokeWidth?: boolean }
>;
