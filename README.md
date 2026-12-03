# Koele Kindjes Klub Messaging

Chat site: Firebase Auth + Firestore for accounts and messages, Cloudinary (free plan) for file transfer, hosted on Netlify. No build step, and no Firebase Storage needed.

```
index.html          markup
css/styles.css      styling
js/config.js        Firebase config + Cloudinary settings (all keys live here)
js/app.js           app logic
firestore.rules     paste into Firebase > Firestore > Rules
netlify.toml        Netlify settings
```

## Do this by hand (one time)

1. **Make a free Cloudinary account** at https://cloudinary.com (no credit card).
   - Copy your **Cloud name** from the Dashboard (top left).
   - Go to Settings (gear) > **Upload** > **Upload presets** > **Add upload preset**.
     Set **Signing mode** to **Unsigned**, save, and copy the preset name.
   - Paste both into `js/config.js` (`cloudName` and `uploadPreset`).
2. **Allow PDF and ZIP delivery** in Cloudinary: Settings > **Security** > tick
   "Allow delivery of PDF and ZIP files". New accounts block these by default, so without this PDFs and zips won't download.
3. **Publish the Firestore rules**: Firebase > Firestore Database > Rules: paste `firestore.rules` > Publish.
4. **Authorize your Netlify domain**: Firebase > Authentication > Settings > Authorized domains > add `your-site.netlify.app`.
5. **Create Firestore indexes if asked**: if the browser console shows a "query requires an index" link, click it and press Create.
6. **Push to GitHub.** Netlify redeploys automatically.

## Notes

- `js/config.js` is public in the browser. That is fine for the Firebase web config and for the Cloudinary cloud name and unsigned preset. Never put a Cloudinary API secret in it.
- Free Cloudinary limits: 10 MB per non-image file, and a monthly usage allowance. Check your Dashboard now and then. Change `maxFileMB` in `js/config.js` if your limit differs.
- Anyone who has a file's link can open it, so treat links as semi-private.
- Old messages with ImgBB images still display.
- Old users created before this version have their e-mail saved as typed. Lookups use lowercase, so if someone can't be found, have them re-save their profile or lowercase the email in their `users` doc.
- Old private channels with `members: null` should be recreated.
- The old ImgBB key is still in your GitHub history. Delete it in your ImgBB account.
