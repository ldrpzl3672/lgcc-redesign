// Attach the manifest for the dashboard opened in Safari.
(() => {
  const portal = new URLSearchParams(location.search).get('department');
  const launchers = new Map([
    ['pro_shop', {title: 'LGCC Pro Shop', manifest: 'lgcc-pro-shop.webmanifest'}],
    ['restaurant', {title: 'LGCC Restaurant', manifest: 'lgcc-restaurant.webmanifest'}],
    ['board', {title: 'LGCC Board', manifest: 'lgcc-board.webmanifest'}]
  ]);
  const launcher = launchers.get(portal);
  if (!launcher) return;

  document.title = launcher.title;
  const manifest = document.createElement('link');
  manifest.rel = 'manifest';
  manifest.href = './' + launcher.manifest;
  const appleTitle = document.createElement('meta');
  appleTitle.name = 'apple-mobile-web-app-title';
  appleTitle.content = launcher.title;
  document.head.append(manifest, appleTitle);

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelector('body > header strong').textContent = launcher.title;
    document.querySelector('#auth h2').textContent = launcher.title + ' sign-in';
  });
})();
