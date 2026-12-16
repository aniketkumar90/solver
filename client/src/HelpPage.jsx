import { Link } from 'react-router-dom';

const SECTIONS = [
  {
    title: '1. Add & Connect a Website',
    desc: 'Start by adding your website URL and selecting its technology stack (Frontend, Backend, Database, CMS, Hosting).',
    steps: [
      'Open Add Website and enter your site name and production HTTPS URL.',
      'After adding, open your website from My Websites to access its mini-sidebar (Connections, Credential Vault, AI Rules, Auto Publisher).',
    ],
    links: [
      { label: 'Go to Add Website', to: '/app/add-website' },
      { label: 'Go to My Websites', to: '/app/websites' },
    ],
  },
  {
    title: '2. Connect WordPress Website',
    desc: 'Connect self-hosted WordPress or WordPress.com sites using Application Passwords or OAuth.',
    steps: [
      'In WordPress Admin → Users → Profile → Application Passwords, create a new password named SOLVER.',
      'Open your Website → Credential Vault: set Integration key = wordpress, Credential name = primary, Credential type = api_token, and Secret = username:application_password.',
      'Open your Website → Connections: select Provider = wordpress, API Base URL = https://yourdomain.com/wp-json/wp/v2, Authentication = Basic auth / App password, click Add provider connection, then Verify read access.',
    ],
    links: [{ label: 'Open My Websites', to: '/app/websites' }],
  },
  {
    title: '3. Connect Custom Backend (Node.js / Next.js / Express)',
    desc: 'Connect any custom CMS or database-backed blog using the SOLVER Connector Token.',
    steps: [
      'Open your Website → Connections and copy/generate your Connector Token.',
      'Add SOLVER_CONNECTOR_TOKEN=<your_token> to your website backend .env or hosting Environment Variables (Vercel / Render / Railway) and redeploy.',
      'Ensure your update/publish endpoint updates both publishedAt and updatedAt when provided so SOLVER refreshes both dates.',
    ],
    links: [{ label: 'Open My Websites', to: '/app/websites' }],
  },
  {
    title: '4. Connect Canva (WebP Featured Images)',
    desc: 'Connect one or multiple Canva accounts to autofill Brand Templates, export, and convert featured images to .webp automatically.',
    steps: [
      'Open Canva from the left sidebar and click Connect Canva.',
      'Log in to Canva and click Allow. You can also click + Add another Canva account anytime.',
    ],
    links: [{ label: 'Go to Canva Connect', to: '/app/canva' }],
  },
  {
    title: '5. Configure AI Rules & Auto-Learn',
    desc: 'Control how AI Fix, Blog Writer, and Auto-Publisher write content for each website.',
    steps: [
      'Open your Website → AI Rules and click Auto-Learn from Website to detect your niche, intro length, and headings from existing posts.',
      'Choose Writing Tone (or Custom to type your own), Linking Preference (Both, Internal Only, External Only, or None), Updates Block Style, and Custom Rules.',
    ],
    links: [{ label: 'Open My Websites', to: '/app/websites' }],
  },
  {
    title: '6. Blogs & Content, Blog Writer & Auto-Publisher',
    desc: 'Optimize existing posts, generate brand-new SEO blogs, or schedule daily automated publishing.',
    steps: [
      'Blogs & Content: Use AI Fix on any draft or published post, or switch Mode (Draft / Publish) above Proposals.',
      'Blog Writer: Enter a topic, pick Draft or Publish, and generate a complete SEO blog with a Canva .webp image.',
      'Auto Publisher: Set daily refresh/publish quotas, start time, and interval, then click Update Daily Schedule or Run Today\'s Batch Now.',
    ],
    links: [{ label: 'Open My Websites', to: '/app/websites' }],
  },
  {
    title: '7. SEO Audits, Keywords & Search Console',
    desc: 'Track rankings, discover keywords, and fix technical SEO issues across your websites.',
    steps: [
      'Run SEO Audits to find missing meta tags, broken links, or thin content.',
      'Use Keywords and Search Console to discover high-impression queries and boost CTR.',
    ],
    links: [
      { label: 'Go to SEO Audits', to: '/app/audits' },
      { label: 'Go to Keywords', to: '/app/keywords' },
      { label: 'Go to Search Console', to: '/app/search-console' },
    ],
  },
];

export default function HelpPage() {
  return (
    <div className="stack">
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>SOLVER Help &amp; Setup Guide</h2>
            <p>Step-by-step instructions to connect websites, configure AI rules, and use every SOLVER feature.</p>
          </div>
        </div>
      </section>

      {SECTIONS.map(sec => (
        <section key={sec.title} className="panel">
          <h3 style={{ marginBottom: '6px' }}>{sec.title}</h3>
          <p style={{ color: '#64748b', marginBottom: '12px' }}>{sec.desc}</p>
          <ol style={{ paddingLeft: '20px', marginBottom: '14px', display: 'grid', gap: '6px', lineHeight: 1.55 }}>
            {sec.steps.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ol>
          <div className="panel-actions">
            {sec.links.map(lnk => (
              <Link key={lnk.to + lnk.label} to={lnk.to} className="btn btn-outline">
                {lnk.label}
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
