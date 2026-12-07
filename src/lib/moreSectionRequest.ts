/** Lets another screen open a page of the More tab: set it, then switch to the tab. Read once when More opens. */
let requested: string | null = null;
export const requestMoreSection = (section: string): void => {
  requested = section;
};
export const takeMoreSectionRequest = (): string | null => {
  const value = requested;
  requested = null;
  return value;
};
