// Public OAuth client IDs for this copy of PaperDesk. These are not secrets:
// they only tell Google and Microsoft which app is asking, and sign-in is only
// accepted from the redirect addresses registered with each ID.
window.PAPERDESK_CONFIG = {
  googleClientId: '956931983556-drh7adbtviofk2pa9tiura4h8bur7kqf.apps.googleusercontent.com',
  microsoftClientId: '7c9a1ca3-94db-44db-9881-52bfd08ebd3a',
  // Where this copy of PaperDesk lives, and the addresses it moved from (move.js offers to bring desks over).
  appUrl: 'https://paperdesk-app.vercel.app/',
  oldOrigins: ['https://691144.github.io'],
};
