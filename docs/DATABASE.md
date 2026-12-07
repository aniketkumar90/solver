# Database notes

MongoDB database name is selected by `MONGODB_URI`. Schemas are defined in `server/models/index.js`, enable timestamps and strict fields, and add ownership, status, and lookup indexes. Email and websiteId are unique. Every website-specific collection stores both `owner` and `websiteId`; services must resolve ownership from the Website record before adding future read/write routes. Never trust a submitted websiteId by itself.

Core relationship: User 1:N Website; Website 1:1 WebsiteSetting and 1:N page, audit, issue, date, metric, keyword, history, version, automation, and backup records. SystemLog stores actor/action/target audit events. Notification belongs to a user.

Phase 2 adds WebsiteConnector (one per site), WebsiteConnection (verification attempts), WebsiteDiscovery (bounded crawl runs), ConnectorActivity, and ConnectorToken. Tokens are stored as SHA-256 hashes and only permit the `public:read` proof scope. Website carries detected technology, confidence, signals, last detection/verification, and connection status. WebsitePage now has per-page title, canonical, description, headings, internal links, images, status, and a unique `(owner, websiteId, url)` index.

Google OAuth credential fields are deliberately absent until token encryption and key management are configured. Do not store provider refresh tokens in plaintext or client code.
