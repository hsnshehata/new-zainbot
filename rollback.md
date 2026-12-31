# Rollback: Editorial (layout5) and Commerce (layout6)

Two independent ways back. Neither needs a migration and neither touches stored data.

## 1. Turn the templates off without a code change (fastest)

Set the store's `adminConfig.landingLayout` back to `layout1` (or whichever template it used
before). The dashboard store form does the same thing through the layout picker.

- Existing stores keep whatever `landingLayout` they already had; nothing is rewritten on deploy.
- `layout5` / `layout6` files stay on disk but are never loaded for that store.
- Reverting a single store this way takes effect on the next storefront page load.

## 2. Revert the commit

```
git revert <commit-sha>      # or: git revert 3e7d1b2   (v1) / the v3 commit
git push origin storefront-layout5-6
```

The revert removes:

- `public/css/layout5.css`, `public/js/layout5.js`
- `public/css/layout6.css`, `public/js/layout6.js`
- `public/js/storefront-template-kit.js`
- the `layout5` / `layout6` entries in `public/js/store-landing.js`
- `layout5` / `layout6` from the `landingLayout` enum in `server/models/Store.js` and the
  validation lists in `server/controllers/storeController.js`
- the two picker entries in `public/js/dashboard-store.js`

**Before deploying the revert**, set any store that already uses `layout5` or `layout6` back to
`layout1`. Otherwise the stored value no longer matches the enum and the dashboard store form
will fall back to `layout1` on the next save.

## What a rollback does not affect

- `layout1`, `layout2`, `layout3`: never modified by this change.
- `layout4`: unchanged. It still resolves to `layout1` assets; that mismatch is a separate
  defect and is not fixed here.
- The default template stays `layout1`.
