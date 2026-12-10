/** The dashboard's "Add item" step: Inventory opens its new-item form once when it is asked to. */
let newItemRequested = false;
export const requestNewItem = (): void => {
  newItemRequested = true;
};
export const takeNewItemRequest = (): boolean => {
  const value = newItemRequested;
  newItemRequested = false;
  return value;
};
