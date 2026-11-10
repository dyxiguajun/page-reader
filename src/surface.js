// Run before CSS: an action popup must declare its size before Chrome measures
// its contents. A tab/HTTP preview still follows the available viewport width.
(() => {
  const views = globalThis.chrome?.extension?.getViews?.({ type: 'popup' }) || [];
  document.documentElement.dataset.surface = views.includes(window) ? 'popup' : 'page';
})();
