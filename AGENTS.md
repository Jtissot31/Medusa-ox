# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v54.0.0/ before writing any code.

## Git branches

**Branche unique : `main` uniquement. Ne pas créer/pousser `master`.**

La branche par défaut GitHub est `main`. Ne recréez pas `master` en local ni sur `origin`.

### Hook optionnel (pre-push)

Pour bloquer localement tout push vers `master` :

```bash
git config core.hooksPath .githooks
```

(Ne pas faire configurer ce réglage par un agent — à activer soi-même.)
