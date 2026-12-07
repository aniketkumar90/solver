export function summarizeCoverage({totalPages,discoveredPages,metadataVersions=[]}) {
  const truncated=totalPages<discoveredPages;
  const legacyMetadataPages=metadataVersions.filter(version=>Number(version||1)<2).length;
  return {partial:truncated||legacyMetadataPages>0,status:truncated||legacyMetadataPages>0?'partial':'completed',coverage:truncated?'page_cap_reached':legacyMetadataPages?'legacy_metadata':'complete',legacyMetadataPages};
}
