// png-to-ico ships ESM only, which ts-jest's CommonJS transform cannot parse.
// It reaches the assistant's unit tests transitively (AssistantToolsService ->
// ProductsService -> ... -> MediaService, which uses it for favicon
// generation) even though no test exercises favicons. Stubbed so the import
// resolves; any test that actually needs .ico conversion should mock
// MediaService itself.
module.exports = () => {
  throw new Error('png-to-ico is stubbed in tests');
};
module.exports.default = module.exports;
