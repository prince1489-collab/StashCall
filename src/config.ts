/**
 * Tester build settings.
 *
 * FEEDBACK_URL: a Google Form or Tally link for tester feedback. Leave
 * empty and "Send feedback" opens the share sheet with a short template.
 */
export const FEEDBACK_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSdiViojzJjUBxT0LghppyjFV0mVhl7WZMFTk1KYmcdToKRwaQ/viewform';

/** The website's pages, linked from Settings. Set up in WEBSITE.md. */
export const SUPPORT_URL = 'https://stashcall.com/support';
export const PRIVACY_URL = 'https://stashcall.com/privacy';

/**
 * Invites open the website, which works whether or not the app is there: it
 * offers the app to install, then opens the invite. The code sits after "#",
 * so the browser never sends it to the website.
 */
const SITE = 'https://stashcall.com';
export const joinLink = (code: string) => `${SITE}/join#${code}`;
export const followLink = (code: string) => `${SITE}/follow#${code}`;
