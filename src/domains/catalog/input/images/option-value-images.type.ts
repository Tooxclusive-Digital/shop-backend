/**
 * The images tagged to one option value ("Navy"), in gallery order.
 *
 * Order is the array order — the admin reorders by drag and sends the
 * whole list, so an explicit position per entry would be a second way
 * to say the same thing and a chance for the two to disagree.
 */
export type OptionValueImagesInput = {
  optionValueId: string;
  imageIds: string[];
};
