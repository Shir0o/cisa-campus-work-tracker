/**
 * Single-Source Bilingual HTML/CSS Newsletter Template
 * Print-only: renders EN or ES at exact 8.5"x11" (1275x1650 @ 150 DPI) for
 * in-app preview, standalone HTML download, and PNG & 1-page PDF export.
 * Not an email template — the digest has no email-distribution path.
 */

import type { NewsletterLang, WeeklyDigest } from './weeklyDigest';

// Standalone print palette; intentionally independent of app theme tokens.
const PRINT_COLORS = {
  c1a1a1a: '1A1A1A',
  c1e4d3b: '1E4D3B',
  c222222: '222222',
  c2b2b2b: '2B2B2B',
  c2c6b52: '2C6B52',
  c333333: '333333',
  c4a4a4a: '4A4A4A',
  c8b1e24: '8B1E24',
  cc5922e: 'C5922E',
  cd9cbb5: 'D9CBB5',
  cede3d2: 'EDE3D2',
  cf4d58d: 'F4D58D',
  cffffff: 'FFFFFF',
} as const;

const LABELS = {
  en: {
    weekPrefix: 'Week',
    updates: 'Updates',
    upcoming: 'Upcoming Events',
    prayers: 'Prayer Burdens',
    scanLabel: 'Connect with us',
  },
  es: {
    weekPrefix: 'Semana',
    updates: 'Actualizaciones',
    upcoming: 'Próximos Eventos',
    prayers: 'Cargas de Oración',
    scanLabel: 'Conéctate',
  },
} as const;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderQrPlaceholderSvg(lang: NewsletterLang): string {
  const ariaAttr = 'aria-label';
  const qrLabel = lang === 'en' ? 'Sign-up QR code' : 'Código QR para registrarse';
  return `
    <svg width="46" height="46" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" ${ariaAttr}="${qrLabel}">
      <rect width="36" height="36" rx="4" fill="#${PRINT_COLORS.cffffff}"/>
      <rect x="3" y="3" width="10" height="10" rx="1.5" stroke="#${PRINT_COLORS.c1e4d3b}" stroke-width="2"/>
      <rect x="6" y="6" width="4" height="4" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="23" y="3" width="10" height="10" rx="1.5" stroke="#${PRINT_COLORS.c1e4d3b}" stroke-width="2"/>
      <rect x="26" y="6" width="4" height="4" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="3" y="23" width="10" height="10" rx="1.5" stroke="#${PRINT_COLORS.c1e4d3b}" stroke-width="2"/>
      <rect x="6" y="26" width="4" height="4" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="16" y="4" width="3" height="3" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="16" y="10" width="3" height="3" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="16" y="16" width="4" height="4" fill="#${PRINT_COLORS.c8b1e24}"/>
      <rect x="4" y="16" width="3" height="3" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="10" y="16" width="3" height="3" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="23" y="16" width="3" height="3" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="29" y="16" width="4" height="3" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="16" y="23" width="3" height="4" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="22" y="22" width="4" height="4" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="29" y="23" width="4" height="4" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="16" y="30" width="5" height="3" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="24" y="29" width="4" height="4" fill="#${PRINT_COLORS.c1e4d3b}"/>
      <rect x="30" y="30" width="3" height="3" fill="#${PRINT_COLORS.c1e4d3b}"/>
    </svg>
  `;
}

export function renderNewsletterHtml(digest: WeeklyDigest, lang: NewsletterLang): string {
  const t = LABELS[lang];
  const updatesHtml = digest.updates
    .map(
      (item) => `
        <li>
          <span class="date-prefix">${escapeHtml(item.dateLabel[lang])}:</span>
          ${escapeHtml(item.text[lang])}
        </li>`
    )
    .join('\n');

  const upcomingHtml = digest.upcomingEvents
    .map(
      (item) => `
        <li>
          <span class="date-prefix">${escapeHtml(item.dateLabel[lang])}:</span>
          ${escapeHtml(item.text[lang])}
        </li>`
    )
    .join('\n');

  const prayersHtml = digest.prayerBurdens
    .map((p) => `<li>${escapeHtml(p.text[lang])}</li>`)
    .join('\n');

  const altAttr = 'alt';
  const heroBlock = digest.heroPhoto.url
    ? `<img src="${escapeHtml(digest.heroPhoto.url)}" ${altAttr}="${escapeHtml(digest.heroPhoto.caption[lang])}" class="hero-img" />`
    : `<div class="hero-placeholder">
         <div class="hero-placeholder-badge">CS@SAC · ${escapeHtml(digest.meta.semester[lang])}</div>
         <div class="hero-placeholder-sub">1275 × 500 Hero Photo Slot</div>
       </div>`;

  return `<!DOCTYPE html>
<!-- Print-only template: 8.5in × 11in page for preview, HTML download, and PDF/PNG printing. -->
<html lang="${lang}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(digest.meta.title)} — ${t.weekPrefix} ${digest.meta.weekNumber}</title>
  <style>
    @page { size: 8.5in 11in; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 8.5in;
      height: 11in;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: #${PRINT_COLORS.cffffff};
      color: #${PRINT_COLORS.c222222};
      -webkit-font-smoothing: antialiased;
    }
    .page {
      width: 8.5in;
      height: 11in;
      display: flex;
      flex-direction: column;
      background: #${PRINT_COLORS.cffffff};
      overflow: hidden;
    }
    .header { padding: 28px 46px 20px; text-align: center; background: #${PRINT_COLORS.cffffff}; }
    .semester {
      font-size: 16px; font-weight: 700; letter-spacing: 0.14em;
      text-transform: uppercase; color: #${PRINT_COLORS.c8b1e24}; margin-bottom: 6px;
    }
    .title {
      font-family: "Arial Narrow", "Impact", "Helvetica Neue", sans-serif;
      font-size: 46px; font-weight: 800; letter-spacing: 0.01em;
      line-height: 1.05; color: #${PRINT_COLORS.cc5922e}; margin-bottom: 8px;
    }
    .subtitle { font-size: 16px; font-weight: 600; color: #${PRINT_COLORS.c333333}; letter-spacing: 0.02em; }
    .hero-wrap { width: 100%; background: #${PRINT_COLORS.cffffff}; }
    .hero-media { width: 100%; height: 290px; overflow: hidden; background: #${PRINT_COLORS.c1e4d3b}; }
    .hero-img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .hero-placeholder {
      width: 100%; height: 100%; display: flex; flex-direction: column;
      align-items: center; justify-content: center;
      background: linear-gradient(135deg, #${PRINT_COLORS.c1e4d3b} 0%, #${PRINT_COLORS.c2c6b52} 55%, #${PRINT_COLORS.c8b1e24} 100%);
      color: #${PRINT_COLORS.cffffff}; gap: 8px;
    }
    .hero-placeholder-badge { font-size: 24px; font-weight: 800; letter-spacing: 0.06em; color: #${PRINT_COLORS.cf4d58d}; }
    .hero-placeholder-sub { font-size: 13px; opacity: 0.85; }
    .caption-bar {
      background: #${PRINT_COLORS.cffffff}; padding: 10px 46px; text-align: center;
      font-size: 14px; font-weight: 600; color: #${PRINT_COLORS.c2b2b2b}; border-bottom: 2px solid #${PRINT_COLORS.cd9cbb5};
    }
    .content {
      flex: 1; background: #${PRINT_COLORS.cede3d2}; padding: 26px 46px 20px;
      display: flex; flex-direction: column; justify-content: space-between;
    }
    .columns { display: grid; grid-template-columns: 1fr 1fr; gap: 34px; }
    .section-title {
      font-size: 20px; font-weight: 800; color: #${PRINT_COLORS.c1e4d3b}; margin-bottom: 11px;
      padding-bottom: 5px; border-bottom: 1.5px solid rgba(30, 77, 59, 0.22);
    }
    .bullet-list { list-style: disc; padding-left: 18px; display: flex; flex-direction: column; gap: 9px; }
    .bullet-list li { font-size: 13.5px; line-height: 1.4; color: #${PRINT_COLORS.c222222}; }
    .date-prefix { font-weight: 700; color: #${PRINT_COLORS.c1a1a1a}; }
    .prayer-section {
      margin-top: 18px; background: rgba(255, 255, 255, 0.58);
      border-left: 4px solid #${PRINT_COLORS.c1e4d3b}; border-radius: 7px; padding: 16px 22px;
    }
    .prayer-section .section-title { border-bottom: none; padding-bottom: 0; margin-bottom: 9px; font-size: 19px; }
    .prayer-list { padding-left: 18px; display: flex; flex-direction: column; gap: 7px; }
    .prayer-list li { font-size: 13.5px; line-height: 1.38; color: #${PRINT_COLORS.c222222}; }
    .footer {
      margin-top: 14px; padding-top: 12px; border-top: 1.5px solid rgba(30, 77, 59, 0.2);
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
    }
    .footer-info { display: flex; flex-direction: column; gap: 4px; }
    .footer-meeting { font-size: 13.5px; font-weight: 700; color: #${PRINT_COLORS.c1e4d3b}; }
    .footer-social { font-size: 12px; color: #${PRINT_COLORS.c4a4a4a}; }
    .footer-qr {
      display: flex; align-items: center; gap: 10px;
      background: rgba(255, 255, 255, 0.72); padding: 6px 10px; border-radius: 8px;
    }
    .footer-qr-label { font-size: 11px; font-weight: 700; color: #${PRINT_COLORS.c1e4d3b}; text-align: right; line-height: 1.25; }
  </style>
</head>
<body>
  <main class="page">
    <header class="header">
      <div class="semester">${escapeHtml(digest.meta.semester[lang])}</div>
      <h1 class="title">${escapeHtml(digest.meta.title)}</h1>
      <div class="subtitle">${t.weekPrefix} ${digest.meta.weekNumber} &nbsp;|&nbsp; ${escapeHtml(digest.meta.formattedDate[lang])}</div>
    </header>

    <section class="hero-wrap">
      <div class="hero-media">
        ${heroBlock}
      </div>
      <div class="caption-bar">${escapeHtml(digest.heroPhoto.caption[lang])}</div>
    </section>

    <section class="content">
      <div>
        <div class="columns">
          <div>
            <h2 class="section-title">${t.updates}</h2>
            <ul class="bullet-list">
              ${updatesHtml}
            </ul>
          </div>
          <div>
            <h2 class="section-title">${t.upcoming}</h2>
            <ul class="bullet-list">
              ${upcomingHtml}
            </ul>
          </div>
        </div>

        <div class="prayer-section">
          <h2 class="section-title">${t.prayers}</h2>
          <ol class="prayer-list">
            ${prayersHtml}
          </ol>
        </div>
      </div>

      <footer class="footer">
        <div class="footer-info">
          <div class="footer-meeting">${escapeHtml(digest.footer.meetingInfo[lang])}</div>
          <div class="footer-social">IG: ${escapeHtml(digest.footer.instagramHandle)} &nbsp;·&nbsp; christianstudentsatsac@gmail.com</div>
        </div>
        <div class="footer-qr">
          <div class="footer-qr-label">${t.scanLabel}<br/>CS@SAC</div>
          ${renderQrPlaceholderSvg(lang)}
        </div>
      </footer>
    </section>
  </main>
</body>
</html>`;
}
