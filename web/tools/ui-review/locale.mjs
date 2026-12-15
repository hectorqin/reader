/**
 * The review scripts assert the Chinese interface. Headless Chromium reports en-US,
 * which an interface following the device language (shared/i18n, `auto`) would turn
 * into English, so every review browser is told its languages are zh-CN.
 */
export const REVIEW_LANGUAGE = 'zh-CN';
export const REVIEW_BROWSER_ARGS = [`--accept-lang=${REVIEW_LANGUAGE}`];
