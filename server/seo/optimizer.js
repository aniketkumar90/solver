export function buildDeterministicSeoFix(recommendation, currentFields = {}) {
  const type = String(recommendation?.type || '').toLowerCase();
  const pageUrl = String(recommendation?.pageUrl || '');
  const baseTitle = String(currentFields.title || '').trim() || deriveTitleFromUrl(pageUrl);

  if (type.includes('title_missing') || type.includes('title_empty') || type.includes('title_too_short')) {
    const proposedTitle = baseTitle.length >= 30 ? baseTitle : `${baseTitle} — Official Guide & Overview`.slice(0, 60);
    return {
      action: 'update_seo_meta',
      proposedFields: { title: proposedTitle },
      rationale: 'Deterministic SEO title optimization (30–60 chars target).'
    };
  }
  if (type.includes('title_too_long')) {
    return {
      action: 'update_seo_meta',
      proposedFields: { title: baseTitle.slice(0, 57).trimEnd() + '...' },
      rationale: 'Deterministic SEO title truncation to <= 60 characters.'
    };
  }
  if (type.includes('description_missing') || type.includes('description_empty') || type.includes('description_too_short')) {
    const desc = String(currentFields.excerpt || currentFields.description || '').trim();
    const proposedDesc = desc.length >= 70
      ? desc.slice(0, 155)
      : `Learn about ${baseTitle}. Explore key details, structured guidance, and up-to-date information.`.slice(0, 155);
    return {
      action: 'update_seo_meta',
      proposedFields: { metaDescription: proposedDesc },
      rationale: 'Deterministic meta description draft (70–155 chars target).'
    };
  }
  if (type.includes('description_too_long')) {
    const desc = String(currentFields.metaDescription || currentFields.excerpt || '').trim();
    return {
      action: 'update_seo_meta',
      proposedFields: { metaDescription: desc.slice(0, 152).trimEnd() + '...' },
      rationale: 'Deterministic meta description truncation to <= 155 characters.'
    };
  }
  if (type.includes('h1_missing') || type.includes('h1_empty')) {
    return {
      action: 'update_draft',
      proposedFields: { title: baseTitle },
      rationale: 'Ensure primary H1/title heading is populated.'
    };
  }

  return {
    action: 'update_seo_meta',
    proposedFields: { title: baseTitle },
    rationale: `Advisory draft generated from SEO recommendation (${type || 'general'}).`
  };
}

function deriveTitleFromUrl(url) {
  try {
    const pathname = new URL(url).pathname.replace(/^\/+|\/+$/g, '');
    if (!pathname) return 'Home';
    const last = pathname.split('/').pop() || 'Page';
    return last.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  } catch {
    return 'Page';
  }
}
