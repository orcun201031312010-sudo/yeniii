import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCampaignOpportunityScore,
  calculateEstimatedEarnings,
  detectBriefLanguage,
  extractCampaignEconomicsFromHtml,
} from './engine';

test('calculateCampaignOpportunityScore stays bounded 5..100 and rewards high CPM, large pool, low competition', () => {
  const highRoi = calculateCampaignOpportunityScore({
    budgetRemaining: 20000,
    budgetRemainingPercent: 95,
    cpmRate: 3.5,
    viewsToBeatTop5: 25000,
    aiBanned: false,
  });
  const lowRoi = calculateCampaignOpportunityScore({
    budgetRemaining: 200,
    budgetRemainingPercent: 8,
    cpmRate: 0.5,
    viewsToBeatTop5: 2500000,
    aiBanned: true,
  });

  assert.ok(highRoi >= 75 && highRoi <= 100);
  assert.ok(lowRoi >= 5 && lowRoi < 45);
  assert.ok(highRoi > lowRoi);
});

test('calculateEstimatedEarnings caps payout at maxPayoutPerClip', () => {
  // 10,000 views * $2.50 CPM = $25.00
  assert.equal(calculateEstimatedEarnings(10_000, 2.5, 500), 25);

  // 1,000,000 views * $2.50 CPM = $2,500 -> capped at $500
  assert.equal(calculateEstimatedEarnings(1_000_000, 2.5, 500), 500);

  // Zero views -> $0
  assert.equal(calculateEstimatedEarnings(0, 2.5, 500), 0);
});

test('detectBriefLanguage detects French, Spanish, German, Portuguese, and English fallback', () => {
  assert.equal(
    detectBriefLanguage(
      'Légende obligatoire pour la vidéo avec dispositif médical uniquement'
    ),
    'French'
  );
  assert.equal(
    detectBriefLanguage(
      'Contenido obligatorio en español para usted con enlace en el perfil'
    ),
    'Spanish'
  );
  assert.equal(
    detectBriefLanguage('Pflicht Beschreibung für das Video mindestens 20s'),
    'German'
  );
  assert.equal(
    detectBriefLanguage('Legenda obrigatório para você no vídeo e perfil'),
    'Portuguese'
  );
  assert.equal(
    detectBriefLanguage('Clip top standup moments with #TomSegura'),
    'English'
  );
});

test('extractCampaignEconomicsFromHtml parses CPM, max payout, and remaining budget', () => {
  const html = `
    <html>
      <body>
        <div>Earn $2.25 / 1k views</div>
        <div>Max payout $750 per clip</div>
        <div>Total Budget $10,000 · Remaining Budget $3,500</div>
      </body>
    </html>
  `;
  const econ = extractCampaignEconomicsFromHtml(html);
  assert.equal(econ.cpmRate, 2.25);
  assert.equal(econ.maxPayoutPerClip, 750);
  assert.equal(econ.budgetRemaining, 3500);
  assert.equal(econ.budgetRemainingPercent, 35);
});
