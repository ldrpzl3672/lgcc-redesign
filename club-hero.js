(() => {
  const photo = document.querySelector('#publicHeroPhoto');
  if (!photo) return;
  const photos = {"spring":"https://media.base44.com/images/public/6a904d0ef6bfe5079a268e1c/b468699f0_BA9CEDEC-8E6D-44E0-BC01-F901CF3CB49A.png","summer":"https://media.base44.com/images/public/6a904d0ef6bfe5079a268e1c/55eddbbdc_241A1721-0150-4D48-AC44-E5840304262D.png","fall":"https://media.base44.com/images/public/6a904d0ef6bfe5079a268e1c/25d535f40_6D959204-DBC6-4F1F-A02F-F641ECFB498B.png","winter":"https://media.base44.com/images/public/6a904d0ef6bfe5079a268e1c/e36b18e86_8F75E9C5-B2E9-4432-871F-B5E362A67504.png"};
  const month = Number(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    month: 'numeric',
  }).format(new Date()));
  const season = month >= 3 && month <= 5 ? 'spring'
    : month >= 6 && month <= 8 ? 'summer'
    : month >= 9 && month <= 11 ? 'fall' : 'winter';
  photo.src = photos[season];
})();
