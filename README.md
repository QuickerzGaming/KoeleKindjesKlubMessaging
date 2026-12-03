# Koele Kindjes Klub Messaging

Chat site: Firebase Auth + Firestore + Firebase Storage, hosted on Netlify. No build step.

```
index.html          markup
css/styles.css      styling
js/config.js        Firebase config + settings (all keys live here)
js/app.js           app logic
firestore.rules     paste into Firebase > Firestore > Rules
storage.rules       paste into Firebase > Storage > Rules
netlify.toml        Netlify settings
```

## Do this by hand (one time)

1. **Turn on Firebase Storage** (needed for file transfer)
   Firebase console > Build > Storage > Get started.
   Storage may require the Blaze (pay-as-you-go) plan on newer projects. It has a free monthly allowance, and you can set a budget alert.
2. **Publish the rules**
   - Firestore Database > Rules: paste `firestore.rules` > Publish.
   - Storage > Rules: paste `storage.rules` > Publish.
3. **Authorize your Netlify domain**
   Authentication > Settings > Authorized domains > add `your-site.netlify.app` (and any custom domain).
4. **Create the Firestore indexes if asked**
   If the browser console shows a "query requires an index" error with a link, click the link and press Create.
5. **Allow downloads from other sites (CORS), only if downloads fail**
   Normally not needed, because files open through download links.
6. **Push to GitHub.** Netlify redeploys automatically.

## Notes

- `js/config.js` is still public in the browser. That is normal for Firebase web config; the rules are what protect your data.
- The ImgBB key is gone: images and all other files now go to Firebase Storage. Old messages with ImgBB images still display.
- Max file size is 25 MB. Change it in `js/config.js` **and** `storage.rules`.
- Storage rules only check that you are logged in. Anyone who has a file's link can open it, so treat links as semi-private.
- Old users created before this version have their e-mail saved as typed. Lookups use lowercase, so if someone can't be found, have them re-save their profile or edit their `users` doc to lowercase.
- Old private channels with `members: null` should be recreated.

## Rotate the old ImgBB key

The old key was committed to GitHub history. Delete it in your ImgBB account.
