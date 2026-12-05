import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

async function generate() {
  const source = path.resolve('src/assets/images/cuttman_app_icon_1792832454771.jpg');
  const publicDir = path.resolve('public');

  if (!fs.existsSync(source)) {
    console.error('Source icon not found:', source);
    process.exit(1);
  }

  // 192x192
  await sharp(source)
    .resize(192, 192, { fit: 'cover' })
    .toFile(path.join(publicDir, 'pwa-192x192.png'));

  // 512x512
  await sharp(source)
    .resize(512, 512, { fit: 'cover' })
    .toFile(path.join(publicDir, 'pwa-512x512.png'));

  // maskable 512x512 (with padding)
  await sharp(source)
    .resize(400, 400, { fit: 'contain', background: { r: 15, g: 23, b: 42, alpha: 1 } })
    .extend({
      top: 56,
      bottom: 56,
      left: 56,
      right: 56,
      background: { r: 15, g: 23, b: 42, alpha: 1 }
    })
    .toFile(path.join(publicDir, 'maskable-512x512.png'));

  // apple-touch-icon 180x180
  await sharp(source)
    .resize(180, 180, { fit: 'cover' })
    .toFile(path.join(publicDir, 'apple-touch-icon.png'));

  console.log('PWA icons generated successfully in /public');
}

generate().catch(err => {
  console.error('Icon generation failed:', err);
  process.exit(1);
});
