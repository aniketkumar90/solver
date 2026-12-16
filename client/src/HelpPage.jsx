import { useState } from 'react';
import { Link } from 'react-router-dom';

const DOCS = [
  {
    id: 'add-website',
    group: 'Getting started',
    title: 'Add & Connect a Website',
    breadcrumb: 'Getting started / Add & Connect a Website',
    intro: 'Add your website to SOLVER so you can run SEO audits, discover pages, configure AI writing rules, and automate publishing.',
    subsections: [
      {
        heading: '1. Register your website',
        steps: [
          'Open Add Website from the left sidebar.',
          'Enter your Website Name and Production HTTPS URL (for example: https://example.com).',
          'Select your Technology Profile (Frontend, Backend, Database, CMS, Hosting) and click Add Website.',
        ],
      },
      {
        heading: '2. Open your website workspace',
        steps: [
          'Go to My Websites and click on your newly added website.',
          'Use the website mini-sidebar to access Overview & Discovery, Blogs & Content, Blog Writer, Auto Publisher, AI Rules, Connections, and Credential Vault.',
        ],
      },
    ],
    links: [
      { label: 'Go to Add Website', to: '/app/add-website' },
      { label: 'Go to My Websites', to: '/app/websites' },
    ],
  },
  {
    id: 'wordpress',
    group: 'Website Connections',
    title: 'Connect WordPress Website',
    breadcrumb: 'Website Connections / Connect WordPress Website',
    intro: 'Connect any self-hosted WordPress site or WordPress.com blog using Application Passwords or OAuth.',
    subsections: [
      {
        heading: '1. Generate WordPress Application Password',
        steps: [
          'Log in to your WordPress Admin dashboard and go to Users → Profile.',
          'Scroll down to Application Passwords, type SOLVER as the name, and click Add New Application Password.',
          'Copy the generated password (for example: abcd 1234 efgh 5678 ijkl mnop).',
        ],
      },
      {
        heading: '2. Save credentials in Credential Vault',
        steps: [
          'Open your Website → Credential Vault.',
          'Set Integration key = wordpress, Credential name = primary, and Credential type = api_token.',
          'In Secret, enter your WordPress username and application password separated by a colon: username:xxxx xxxx xxxx xxxx xxxx xxxx, then click Save encrypted credential.',
        ],
      },
      {
        heading: '3. Add & verify the connection',
        steps: [
          'Open your Website → Connections.',
          'Select Provider adapter = wordpress, API Base URL = https://yourdomain.com/wp-json/wp/v2, and Authentication method = Basic auth / App password.',
          'Click Add provider connection, then click Verify read access.',
        ],
      },
    ],
    links: [{ label: 'Open My Websites', to: '/app/websites' }],
  },
  {
    id: 'custom-backend',
    group: 'Website Connections',
    title: 'Connect Custom Backend (Node.js / Next.js)',
    breadcrumb: 'Website Connections / Connect Custom Backend',
    intro: 'Connect custom CMS or MongoDB/SQL-backed blogs using the SOLVER Connector Token.',
    subsections: [
      {
        heading: '1. Add SOLVER_CONNECTOR_TOKEN',
        steps: [
          'Open your Website → Connections and copy your Connector Token.',
          'Add SOLVER_CONNECTOR_TOKEN=<your_token> to your backend .env file or hosting Environment Variables (Vercel, Render, or Railway) and redeploy.',
        ],
      },
      {
        heading: '2. Support publishedAt & updatedAt',
        steps: [
          'In your backend update/publish route, update both publishedAt and updatedAt when sent by SOLVER so both dates refresh to today.',
        ],
      },
    ],
    links: [{ label: 'Open My Websites', to: '/app/websites' }],
  },
  {
    id: 'canva',
    group: 'Integrations',
    title: 'Connect Canva (WebP Featured Images)',
    breadcrumb: 'Integrations / Connect Canva',
    intro: 'Connect one or multiple Canva accounts to autofill Brand Templates, export designs, and convert featured images to .webp automatically.',
    subsections: [
      {
        heading: '1. Authorize your Canva account',
        steps: [
          'Open Canva from the left sidebar.',
          'Click Connect Canva, sign in to Canva, and click Allow.',
          'To link another Canva account later, click + Add another Canva account.',
        ],
      },
    ],
    links: [{ label: 'Go to Canva Connect', to: '/app/canva' }],
  },
  {
    id: 'ai-rules',
    group: 'AI & Automation',
    title: 'Configure AI Rules & Auto-Learn',
    breadcrumb: 'AI & Automation / Configure AI Rules',
    intro: 'Customize how AI Fix, Blog Writer, and Auto-Publisher write content, format intros, and handle links for each website.',
    subsections: [
      {
        heading: '1. Auto-Learn from existing posts',
        steps: [
          'Open your Website → AI Rules and click Auto-Learn from Website to detect your niche, intro length, and common headings.',
        ],
      },
      {
        heading: '2. Set Tone, Linking & Custom Rules',
        steps: [
          'Choose Writing Tone (or select Custom to write your own persona).',
          'Set Linking Preference: Both Internal & External, Internal Links Only, External Links Only, or No Links.',
          'Set Updates Block Style, Intro Max Words, and any website-specific Custom Rules, then click Save AI Rules.',
        ],
      },
    ],
    links: [{ label: 'Open My Websites', to: '/app/websites' }],
  },
  {
    id: 'auto-publisher',
    group: 'AI & Automation',
    title: 'Blogs & Content, Blog Writer & Auto-Publisher',
    breadcrumb: 'AI & Automation / Auto-Publisher & Writer',
    intro: 'Optimize existing posts, generate new SEO blogs with Canva images, or schedule daily automated publishing.',
    subsections: [
      {
        heading: '1. Blogs & Content and Blog Writer',
        steps: [
          'Blogs & Content: Run AI Fix on any draft or published post, or switch Mode (Draft / Publish) above Proposals.',
          'Blog Writer: Enter a topic, choose Draft or Publish, and generate a complete SEO blog with a Canva .webp featured image.',
        ],
      },
      {
        heading: '2. Daily AI Auto-Publisher',
        steps: [
          'Open your Website → Auto Publisher.',
          'Set Daily Published Posts to Refresh, Daily Drafts to Publish, Daily Start Time, and Gap Between Each Post.',
          'Set Automation Status to Active (Auto) and click Update Daily Schedule (or Run Today\'s Batch Now).',
        ],
      },
    ],
    links: [{ label: 'Open My Websites', to: '/app/websites' }],
  },
  {
    id: 'seo-tools',
    group: 'SEO & Analytics',
    title: 'SEO Audits, Keywords & Search Console',
    breadcrumb: 'SEO & Analytics / Audits, Keywords & GSC',
    intro: 'Monitor technical SEO health, discover high-impression keywords, and improve click-through rates.',
    subsections: [
      {
        heading: '1. Run audits and track queries',
        steps: [
          'Use SEO Audits to scan pages for missing metadata, thin content, or broken links.',
          'Use Keywords and Search Console to find high-impression queries and optimize titles.',
        ],
      },
    ],
    links: [
      { label: 'Go to SEO Audits', to: '/app/audits' },
      { label: 'Go to Keywords', to: '/app/keywords' },
      { label: 'Go to Search Console', to: '/app/search-console' },
    ],
  },
];

export default function HelpPage() {
  const [activeId, setActiveId] = useState(DOCS[0].id);
  const current = DOCS.find(d => d.id === activeId) || DOCS[0];
  const groups = [...new Set(DOCS.map(d => d.group))];

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '240px minmax(0, 1fr) 210px',
        gap: '20px',
        alignItems: 'start',
      }}
    >
      {/* Left Docs Sidebar */}
      <aside className="panel" style={{ padding: '14px' }}>
        <div style={{ fontSize: '12px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '10px' }}>
          SOLVER Docs
        </div>
        {groups.map(group => (
          <div key={group} style={{ marginBottom: '14px' }}>
            <div style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a', marginBottom: '6px' }}>{group}</div>
            <div style={{ display: 'grid', gap: '4px' }}>
              {DOCS.filter(d => d.group === group).map(doc => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => setActiveId(doc.id)}
                  style={{
                    textAlign: 'left',
                    padding: '7px 10px',
                    borderRadius: '8px',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: '13px',
                    background: doc.id === activeId ? '#fff1eb' : 'transparent',
                    color: doc.id === activeId ? '#ea580c' : '#334155',
                    fontWeight: doc.id === activeId ? 600 : 400,
                  }}
                >
                  {doc.title}
                </button>
              ))}
            </div>
          </div>
        ))}
      </aside>

      {/* Center Article Content */}
      <main className="panel" style={{ padding: '24px' }}>
        <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>{current.breadcrumb}</div>
        <h2 style={{ fontSize: '24px', marginBottom: '10px' }}>{current.title}</h2>
        <p style={{ color: '#475569', lineHeight: 1.6, marginBottom: '20px', paddingBottom: '16px', borderBottom: '1px solid #e2e8f0' }}>
          {current.intro}
        </p>

        {current.subsections.map(sub => (
          <section key={sub.heading} style={{ marginBottom: '20px' }}>
            <h3 style={{ fontSize: '16px', marginBottom: '10px' }}>{sub.heading}</h3>
            <ol style={{ paddingLeft: '20px', display: 'grid', gap: '8px', lineHeight: 1.6, color: '#1e293b' }}>
              {sub.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </section>
        ))}

        <div className="panel-actions" style={{ marginTop: '20px', paddingTop: '16px', borderTop: '1px solid #e2e8f0' }}>
          {current.links.map(lnk => (
            <Link key={lnk.to + lnk.label} to={lnk.to} className="btn btn-dark">
              {lnk.label}
            </Link>
          ))}
        </div>
      </main>

      {/* Right Table of Contents */}
      <aside className="panel" style={{ padding: '14px' }}>
        <div style={{ fontSize: '12px', fontWeight: 700, color: '#0f172a', marginBottom: '8px' }}>
          Table of contents
        </div>
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '8px', fontSize: '13px', color: '#475569' }}>
          {current.subsections.map(sub => (
            <li key={sub.heading}>{sub.heading}</li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
