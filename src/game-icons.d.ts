// Typed loosely on purpose: inferring a type from the 6 MB JSON file would slow down the type checker.
declare module '@iconify-json/game-icons/icons.json' {
  const data: unknown;
  export default data;
}
