/**
 * The app's language for text the screen translation cannot reach, such as the browser's own confirm and alert
 * boxes. startAutoTranslate sets it; English until then.
 */
let current = (english: string) => english;
export const setSayer = (next?: (english: string) => string) => {
  current = next || ((english) => english);
};
export const say = (english: string) => current(english);
