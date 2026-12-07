/**
 * Sheet names Excel accepts: at most 31 characters, none of : \ / ? * [ ],
 * and no two the same (a second "Warehouse" becomes "Warehouse (2)").
 */
export function sheetNames<T extends { sheetName: string }>(sheets: T[]): T[] {
  const used = new Set<string>();
  return sheets.map((sheet) => {
    const base =
      sheet.sheetName
        .replace(/[:\\/?*[\]]/g, ' ')
        .trim()
        .slice(0, 31) || 'Sheet';
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    return { ...sheet, sheetName: name };
  });
}
