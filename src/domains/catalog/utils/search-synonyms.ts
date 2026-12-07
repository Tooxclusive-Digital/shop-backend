/**
 * Words shoppers use for the same thing, for the storefront search box.
 * Searching any word in a group also finds products named with the
 * others, so "bedsheet" finds a "Sheet Set" and "trainers" finds
 * "Sneakers".
 *
 * Kept to everyday shop vocabulary that holds for any store in the
 * trade, not one merchant's catalogue. Each entry is plain words: two
 * words also match written as one or hyphenated ("bed sheet" matches
 * "bedsheet" and "bed-sheet"), and a plural is matched automatically, so
 * neither needs its own entry.
 *
 * A group should hold words for the same thing, not related things: a
 * shopper searching "duvet" wants duvets, not every bedroom product.
 */
export const SEARCH_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  // Bedroom
  ['bedsheet', 'bed sheet', 'sheet'],
  ['bed linen', 'bedding'],
  ['duvet', 'comforter', 'quilt'],
  ['pillowcase', 'pillow case', 'pillow cover', 'pillowslip'],
  ['bedspread', 'bed spread', 'coverlet'],
  ['mattress protector', 'mattress cover'],
  ['mattress topper', 'topper'],
  ['blanket', 'throw'],
  ['cushion', 'throw pillow'],

  // Bathroom
  ['bath mat', 'bathmat', 'bath rug'],
  ['bathrobe', 'bath robe', 'robe', 'dressing gown'],
  ['washcloth', 'face cloth'],
  ['body wash', 'shower gel'],

  // Living and dining
  ['sofa', 'couch', 'settee'],
  ['curtain', 'drape'],
  ['rug', 'carpet'],
  ['tablecloth', 'table cloth', 'table cover'],
  ['napkin', 'serviette'],
  ['tea towel', 'dish towel', 'kitchen towel'],
  ['mug', 'cup'],
  ['flask', 'thermos'],

  // Clothing and accessories
  ['t shirt', 'tshirt', 'tee'],
  ['trousers', 'pants', 'slacks'],
  ['sneakers', 'trainers'],
  ['jumper', 'sweater', 'pullover'],
  ['hoodie', 'hoody'],
  ['vest', 'singlet', 'tank top'],
  ['swimsuit', 'swimwear', 'bathing suit', 'swimming costume'],
  ['slippers', 'slides', 'sliders'],
  ['handbag', 'purse'],
  ['kaftan', 'caftan'],
  ['wristwatch', 'watch'],
  ['glasses', 'spectacles', 'eyeglasses'],

  // Beauty
  ['perfume', 'fragrance', 'cologne'],
  ['moisturiser', 'moisturizer'],

  // Electronics and appliances
  ['fridge', 'refrigerator'],
  ['cooker', 'stove'],
  ['tv', 'television'],
  ['phone', 'smartphone', 'cellphone'],
  ['earphones', 'earbuds', 'headphones'],

  // Spelling: British and American
  ['grey', 'gray'],
  ['colour', 'color'],
  ['jewellery', 'jewelry'],
];
