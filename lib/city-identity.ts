// Exports and pasted data can contain both a legal and a trading name.
export function splitIdentity(value: string) {
  const [name, ...titles] = value.split(/\|\||\/\//).map(part => part.trim());
  return { name, title: titles.filter(Boolean).join(' · ') };
}
export function legalName(value: string) {
  return splitIdentity(value).name;
}
