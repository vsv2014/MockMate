import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const publicDir = path.join(root, 'public')
const base = 'https://mock-mate-theta-nine.vercel.app'
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const exists = file => fs.existsSync(path.join(root, file))
function verify(ok, message) { if (!ok) throw new Error(`Commercial content: ${message}`) }

const sitemap = read('public/sitemap.xml')
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1])
verify(urls.length >= 15, 'sitemap should include the commercial content set')
verify(new Set(urls).size === urls.length, 'sitemap contains duplicate URLs')
for (const url of urls) {
  verify(url.startsWith(base + '/'), `sitemap URL is not on the official site: ${url}`)
  const relative = url.slice(base.length)
  const file = relative === '/' ? 'public/landing.html' : relative.endsWith('/') ? `public${relative}index.html` : `public${relative}`
  verify(exists(file), `sitemap target is missing: ${file}`)
}
verify(read('public/robots.txt').includes(`Sitemap: ${base}/sitemap.xml`), 'robots sitemap URL drift')

const contentFiles = [
  'public/guides/mock-interview-practice.html',
  'public/guides/system-design-clarifying-questions.html',
  'public/guides/evidence-based-interview-feedback.html',
  'public/roles/software-engineering-interview-preparation.html',
  'public/roles/product-management-interview-preparation.html',
  'public/compare/mockmate-vs-generic-ai-chat.html',
  'public/compare/ai-practice-vs-peer-practice.html',
]
for (const file of contentFiles) {
  const html = read(file)
  verify(html.includes('application/ld+json'), `${file} lacks structured metadata`)
  verify(html.includes(`<link rel="canonical" href="${base}/${file.slice('public/'.length)}">`), `${file} canonical drift`)
  verify(html.includes('href="/skills.html"') && html.includes('href="/demo.html"'), `${file} lacks a free conversion path`)
  verify(!/guarantee[ds]? (?:a )?(?:job|offer|hiring)|undetectable|#1 interview/i.test(html), `${file} contains an unsupported outcome claim`)
}
const landing = read('public/landing.html')
verify(landing.includes('href="/demo.html"') && landing.includes('href="/pricing.html"'), 'landing lacks free demo/pricing conversion links')
verify(landing.includes('application/ld+json'), 'landing lacks WebSite/Organization metadata')
verify(read('public/pricing.html').includes('No live payment has been accepted'), 'pricing payment disclosure drift')
verify(read('public/pricing.html').includes('HYPOTHESIS'), 'pricing hypothesis disclosure drift')
console.log(`Commercial content verified: ${urls.length} sitemap URLs, ${contentFiles.length} structured content pages.`)
