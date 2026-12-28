const crypto = require('crypto');

function normalizeUrl(input) {
  const trimmed = input.trim();

  if (!trimmed) {
    throw new Error('A URL is required.');
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  try {
    return new URL(`https://${trimmed}`).toString();
  } catch (error) {
    throw new Error(`Invalid URL: ${input}`);
  }
}

const MAX_SLUG_LENGTH = 80;

// Most filesystems cap a filename at 255 bytes, and URLs with long query
// strings blow past that. Long slugs are cut short, and a hash of the full URL
// keeps two URLs with the same prefix from sharing a filename.
function reportBaseName(url, date = new Date()) {
  let slug = url.replace(/^https?:\/\//i, '').replace(/[^a-z0-9]/gi, '-').toLowerCase();
  if (slug.length > MAX_SLUG_LENGTH) {
    const hash = crypto.createHash('sha1').update(url).digest('hex').slice(0, 8);
    slug = `${slug.slice(0, MAX_SLUG_LENGTH)}-${hash}`;
  }
  const timestamp = date.toISOString().replace(/[:.]/g, '-');
  return `${slug}-${timestamp}`;
}

module.exports = { normalizeUrl, reportBaseName };
