# Health source approval manifest

Automatic health publishing is deliberately **locked** until every configured RSS feed is reviewed. The runtime checks `DATA_DIR/health-source-approvals.json` against the exact active feed IDs and normalized feed URLs, validates the approval dates and HTTPS government domains, and restricts each feed to the item hosts and content types recorded here.

**This is not legal advice or an automated license check.** An operator must read the source's current reuse terms and verify the feed and item pages. Only approve a source when the relevant department's terms or written permission clearly permit the intended attributed reuse and AI-assisted derivative/publication. If rights are unclear, leave the feed unapproved. Exclude third-party material; a government host alone does not prove ownership or reuse rights.

No source has been approved by this example. The 36-territory draft is only a research draft, not a source approval manifest.

## File location and gates

- Create `DATA_DIR/health-source-approvals.json` as a JSON array. An absent file is treated as an empty manifest.
- `AUTO_RSS_SOURCE_MAP_APPROVED=1` is a separate operator attestation. It does not bypass manifest validation.
- Every configured feed, including the default PIB feed and any feed added in Admin, must have exactly one current entry. A newly added or changed feed locks publishing until reviewed and recorded.
- Keep `AUTO_RSS_PUBLISH_ENABLED=0` until the provider, source approvals, durable storage, and operational checks are all ready. The daily cap defaults to eight posts.
- The manifest is loaded at startup. Restart the service after changing it.

## Entry fields

Each array item must contain (the feed URL is compared after standard normalization of host, tracking parameters, query order, and fragment):

```json
{
  "feedId": "<exact id shown in /admin/auto>",
  "feedUrl": "<exact configured HTTPS RSS/Atom URL>",
  "itemHosts": ["<exact verified official .gov.in or .nic.in item-link host>"],
  "contentScope": ["health-update", "health-awareness"],
  "termsUrl": "<official HTTPS .gov.in or .nic.in policy/permission URL>",
  "reuseBasis": "<operator's short explanation of the reviewed reuse permission and limits>",
  "reuseConfirmed": true,
  "thirdPartyExcluded": true,
  "approvedBy": "<responsible operator or editor>",
  "approvedAt": "YYYY-MM-DD",
  "expiresAt": "YYYY-MM-DD"
}
```

Rules enforced by code:

- `feedId` and `feedUrl` must match the active feed; duplicate, unknown, or missing feeds block the map.
- `itemHosts` are exact hostnames, without wildcards, ports, or URL paths. Item URLs must use HTTPS and match one of these government/NIC hosts.
- `contentScope` contains only `health-update` and/or `health-awareness`. Awareness scope should be granted only when the source and its reuse terms support it.
- `termsUrl` must itself be an HTTPS `.gov.in` or `.nic.in` URL. `reuseBasis` must document the reviewed permission; both confirmation fields must be true.
- `approvedAt` cannot be in the future or older than 366 days. `expiresAt` must be in the future and no more than 366 days after approval.

The code cannot independently determine copyright ownership, permission scope, whether an individual item contains third-party material, or whether an AI summary is semantically faithful. Approval therefore remains an accountable editorial/legal decision, and all auto-generated items must remain attributed to the original source. If these conditions cannot be verified, do not enable publishing.
