import { findJobs } from './_lib/jobs.js'
import { publicJobDescription } from './_lib/publicJobDescription.js'
import { postHandler } from './_handler.js'

const rankJobs = postHandler(findJobs)
const previewPublicJob = postHandler(publicJobDescription, undefined, { cancelOnDisconnect: true })

// POST /api/jobs — rank live job postings against the resume. The Vercel rewrite
// for /api/public-job-description reuses this function without adding a function.
export default async function handler(req, res) {
  const route = Array.isArray(req.query?.route) ? req.query.route[0] : req.query?.route
  if (route === 'public-job-description') return previewPublicJob(req, res)
  return rankJobs(req, res)
}
