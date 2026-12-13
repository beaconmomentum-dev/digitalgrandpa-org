import { defineConfig } from 'vite'
import fs from 'node:fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const foundationScript = {
  name: 'digital-grandpa-foundation-script',
  enforce: 'pre',
  transformIndexHtml(html) {
    return html.replaceAll(
      '<script src="dg-foundation.js" defer></script>',
      '<script src="/dg-foundation.js" defer></script>',
    )
  },
}

function copyFoundingYearPackage() {
  return {
    name: 'copy-founding-year-package',
    apply: 'build',
    closeBundle() {
      const dist = path.resolve(__dirname, 'dist')
      fs.mkdirSync(dist, { recursive: true })
      fs.copyFileSync(
        path.resolve(__dirname, 'founding-year.html'),
        path.join(dist, 'founding-year.html'),
      )
      fs.copyFileSync(
        path.resolve(__dirname, 'the-light-kept-traveling.html'),
        path.join(dist, 'the-light-kept-traveling.html'),
      )
      fs.copyFileSync(
        path.resolve(__dirname, 'the-light-kept-traveling.js'),
        path.join(dist, 'the-light-kept-traveling.js'),
      )
      fs.copyFileSync(
        path.resolve(__dirname, 'the-light-kept-traveling-downloads.json'),
        path.join(dist, 'the-light-kept-traveling-downloads.json'),
      )
      fs.copyFileSync(
        path.resolve(__dirname, 'the-light-kept-traveling-support.js'),
        path.join(dist, 'the-light-kept-traveling-support.js'),
      )
      fs.mkdirSync(path.join(dist, 'light-kept-traveling'), { recursive: true })
      fs.copyFileSync(
        path.resolve(__dirname, 'light-kept-traveling/index.html'),
        path.join(dist, 'light-kept-traveling/index.html'),
      )
      fs.copyFileSync(
        path.resolve(__dirname, 'founding-year-thank-you.html'),
        path.join(dist, 'founding-year-thank-you.html'),
      )
      fs.copyFileSync(
        path.resolve(__dirname, 'volume-7.html'),
        path.join(dist, 'volume-7.html'),
      )
      fs.copyFileSync(
        path.resolve(__dirname, 'volume-7-thank-you.html'),
        path.join(dist, 'volume-7-thank-you.html'),
      )
      for (const page of ['books.html', 'volume-1.html', 'volume-2.html', 'volume-3.html', 'volume-4.html', 'volume-5.html', 'volume-6.html',
        'volume-1-thank-you.html', 'volume-2-thank-you.html', 'volume-3-thank-you.html', 'volume-4-thank-you.html', 'volume-5-thank-you.html', 'volume-6-thank-you.html']) {
        fs.copyFileSync(path.resolve(__dirname, page), path.join(dist, page))
      }
      fs.cpSync(
        path.resolve(__dirname, 'founding-year-assets'),
        path.join(dist, 'founding-year-assets'),
        { recursive: true },
      )
    },
  }
}

const sitewideMetadataAssets = {
  name: 'digital-grandpa-stable-metadata-assets',
  generateBundle() {
    const assets = [
      'manifest.json',
      'digital-grandpa-mark.svg',
      'favicon.svg',
      'digital-grandpa-mark-source.webp',
      'favicon.ico',
      'favicon.png',
      'favicon.webp',
      'favicon-16.png',
      'favicon-32.png',
      'favicon-48.png',
      'apple-touch-icon.png',
      'icon-192.png',
      'icon-512.png',
      'icon-192.ico',
      'icon-512.ico',
      'images/digital-grandpa-social-preview.png',
      'images/digital-grandpa-social-preview.svg',
    ]
    for (const file of assets) {
      this.emitFile({
        type: 'asset',
        fileName: file,
        source: fs.readFileSync(path.resolve(__dirname, file)),
      })
    }
  },
}

export default defineConfig({
  publicDir: path.resolve(__dirname, 'static'),
  plugins: [foundationScript, sitewideMetadataAssets, copyFoundingYearPackage()],
  build: {
    rollupOptions: {
      input: {
        home: path.resolve(__dirname, 'index.html'),
        fieldNotes: path.resolve(__dirname, 'field-notes.html'),
        stories: path.resolve(__dirname, 'stories.html'),
        resources: path.resolve(__dirname, 'resources.html'),
        about: path.resolve(__dirname, 'about.html'),
        support: path.resolve(__dirname, 'support.html'),
        porchLightPolicies: path.resolve(__dirname, 'porch-light-policies.html'),
        // books.html is the Porch Light library index (Dec 7, 2026): copied as-is after the build, like volume-7.html.
        booksThankYou: path.resolve(__dirname, 'books-thank-you.html'),
      },
    },
  },
})
