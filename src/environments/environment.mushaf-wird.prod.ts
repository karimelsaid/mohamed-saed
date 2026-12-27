export const environment = {
  production: true,
  apiBaseUrl: 'https://karamawy.com/api',
  ssrApiBaseUrl: 'https://karamawy.com/api',  // ← استخدم نفس API URL في production
  uploadsBaseUrl: 'https://karamawy.com/uploads/books',
  googleClientId: '933338292435-c9bk3oo6i1oe3qkhkvp8crflmthhg0kc.apps.googleusercontent.com',
  androidGoogleClientId: '933338292435-mdpbppoua97gt3vt2bidpip89q0rjjue.apps.googleusercontent.com',
  mushafBaseUrl: 'https://karamawy.com/uploads/mushaf_assets',
  paymentCallbackUrl: 'https://karamawy.com/order/callback',
  // ASR Service URL for voice review (update this to actual production URL)
  asrServiceUrl: 'https://karamawy.com',  // ← استخدم نفس domain في production
  transcriptionApiUrl: 'https://karamawy.com/api/transcription',
  // mushaf-wird bundles hafs_v1 data + fonts inside the app package (mushaf-public assets)
  bundledMushafAssets: true
};
