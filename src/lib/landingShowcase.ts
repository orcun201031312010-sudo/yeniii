import type { PublicAuditFeedItem } from '../../shared/types';
import type { AreaChartPoint } from '../components/MotionPrimitives';

export type ShowcaseViewTab = 'brief' | 'hooks' | 'shield';

export interface ShowcaseClipXRay {
  hookFormula: string;
  cutCadence: string;
  captionPlacement: string;
}

export interface ShowcaseClipRow {
  rank: string;
  platform: string;
  handle: string;
  views: string;
  velocity: string;
  estPayout: string;
  xray: ShowcaseClipXRay;
}

export interface ShowcaseHookPreview {
  id: string;
  angle: string;
  hookScript: string;
  holdRate: string;
  targetDuration: string;
}

export interface ShowcaseCapCutBlueprint {
  aspectRatio: string;
  cutInterval: string;
  captionStyle: string;
  audioLayer: string;
  segments: Array<{
    window: string;
    label: string;
    cue: string;
    widthPct: number;
  }>;
}

export interface ShowcaseShieldCheck {
  id: string;
  ruleName: string;
  status: 'PASS' | 'LOCKED';
  detail: string;
}

export interface ShowcaseCampaignDetail {
  presetKey: string;
  budgetPercent: number;
  budgetDollars: number;
  budgetRemaining: string;
  cutoffDate: string;
  requiredMention: string;
  mandatoryHashtags: string;
  opportunityScore: number;
  opportunityLabel: string;
  peakVelocityLabel: string;
  velocityChart: AreaChartPoint[];
  topClips: ShowcaseClipRow[];
  hooksPreview: ShowcaseHookPreview[];
  capCutBlueprint: ShowcaseCapCutBlueprint;
  shieldScore: number;
  shieldSampleCaption: string;
  shieldChecks: ShowcaseShieldCheck[];
}

const HEX_TOKEN_REGEX = /^(?:[0-9a-f]{6,}|[0-9a-f]{4,}-[0-9a-f]{4,})$/i;
const UUID_SEGMENT_REGEX = /\b[0-9a-f]{6,}(?:-[0-9a-f]{4,})+\b/gi;
const GENERIC_TITLE_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'campaign',
  'campaigns',
  'clipping',
  'clips',
  'clip',
  'viral',
  'ugc',
  'official',
  'special',
  'podcast',
  'highlights',
  'x',
]);

export function hasHexHashToken(text: string): boolean {
  const tokens = String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return tokens.some((tok) => {
    if (tok.length >= 6 && /^[0-9a-f]+$/.test(tok) && /[0-9]/.test(tok) && /[a-f]/.test(tok)) {
      return true;
    }
    if (/^[0-9a-f]{8,}$/.test(tok) && /\d/.test(tok)) {
      return true;
    }
    return false;
  });
}

function buildVelocityChartPoints(dailyViews: number[], cpmRate: number): AreaChartPoint[] {
  const safeCpm = Math.max(0.25, cpmRate || 1.5);
  const labels = ['Day -6', 'Day -5', 'Day -4', 'Day -3', 'Day -2', 'Day -1', 'Live'];
  return labels.map((label, idx) => {
    const views = Math.max(1000, Math.round(dailyViews[idx] ?? dailyViews[dailyViews.length - 1] ?? 25000));
    const burnUsd = (views / 1000) * safeCpm;
    return {
      label,
      value: views,
      secondaryLabel: `Burn $${burnUsd.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`,
    };
  });
}

const CURATED_PRESETS: Record<string, ShowcaseCampaignDetail> = {
  'biz2gig-ugc-campaign': {
    presetKey: 'biz2gig-ugc-campaign',
    budgetPercent: 78,
    budgetDollars: 23400,
    budgetRemaining: '$23,400',
    cutoffDate: 'Post-May 18 Uploads',
    requiredMention: '@biz2gig',
    mandatoryHashtags: '#biz2gig #ugc #sidehustle',
    opportunityScore: 93,
    opportunityLabel: 'Breakout Surge',
    peakVelocityLabel: '+194.2K views/day',
    velocityChart: buildVelocityChartPoints([18400, 31200, 96500, 74800, 128400, 162900, 194200], 2.0),
    topClips: [
      {
        rank: '#1',
        platform: 'TikTok',
        handle: '@biz2gig',
        views: '1,620,400',
        velocity: '194.2K/day',
        estPayout: '$3,240.80',
        xray: {
          hookFormula: '0.0s payout receipt screen + 1-line side-hustle question',
          cutCadence: '1.6s avg cut',
          captionPlacement: 'Upper-center safe zone · 2-word highlight sync',
        },
      },
      {
        rank: '#2',
        platform: 'Instagram Reels',
        handle: '@gigworkflow',
        views: '1,084,900',
        velocity: '138.6K/day',
        estPayout: '$2,169.80',
        xray: {
          hookFormula: 'Split-screen dashboard walkthrough with live timer overlay',
          cutCadence: '1.9s avg cut',
          captionPlacement: 'Mid-lower third · high-contrast white/emerald',
        },
      },
      {
        rank: '#3',
        platform: 'YouTube Shorts',
        handle: '@ugc_playbook',
        views: '742,100',
        velocity: '96.4K/day',
        estPayout: '$1,484.20',
        xray: {
          hookFormula: '3-step checklist opener with rapid B-roll zoom punch-ins',
          cutCadence: '2.1s avg cut',
          captionPlacement: 'Center safe frame · crisp sans pop-in',
        },
      },
      {
        rank: '#4',
        platform: 'TikTok',
        handle: '@remote_hustle_lab',
        views: '518,300',
        velocity: '71.0K/day',
        estPayout: '$1,036.60',
        xray: {
          hookFormula: 'Direct-to-camera mistake callout + app UI screen recording',
          cutCadence: '1.7s avg cut',
          captionPlacement: 'Top third above product UI · 3 words max',
        },
      },
      {
        rank: '#5',
        platform: 'Instagram Reels',
        handle: '@creator_ops_daily',
        views: '364,800',
        velocity: '52.4K/day',
        estPayout: '$729.60',
        xray: {
          hookFormula: 'Before/after hourly rate comparison bar in first 1.8s',
          cutCadence: '2.2s avg cut',
          captionPlacement: 'Lower-center safe zone · clean outline',
        },
      },
    ],
    hooksPreview: [
      {
        id: 'b2g-1',
        angle: 'Curiosity Gap',
        hookScript: 'Most people ignore local skill gigs paying $45/hr from their phone — here is the exact filter.',
        holdRate: '76.4% 3s hold',
        targetDuration: '21s cut',
      },
      {
        id: 'b2g-2',
        angle: 'Contrarian Proof',
        hookScript: 'Stop applying to 50 cold listings. One verified Biz2Gig profile pulls inbound briefs daily.',
        holdRate: '71.8% 3s hold',
        targetDuration: '18s cut',
      },
      {
        id: 'b2g-3',
        angle: 'Screen Walkthrough',
        hookScript: 'Watch me turn a 20-minute errand brief into a verified payout inside the Biz2Gig app.',
        holdRate: '68.9% 3s hold',
        targetDuration: '24s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Vertical (1080x1920)',
      cutInterval: '1.6s - 2.0s',
      captionStyle: '2-3 word bold pop · Emerald keyword accent',
      audioLayer: '-14 LUFS voiceover + subtle UI click SFX on beat',
      segments: [
        { window: '0.0 - 2.8s', label: 'Hook + UI Proof', cue: 'Zoom 112% -> 100%', widthPct: 24 },
        { window: '2.8 - 11.5s', label: 'Step Breakdown', cue: '3 screen cuts', widthPct: 44 },
        { window: '11.5 - 19.0s', label: 'Payout Loop', cue: 'CTA + bio pointer', widthPct: 32 },
      ],
    },
    shieldScore: 98,
    shieldSampleCaption: 'Turning weekend skills into steady payouts with @biz2gig #biz2gig #ugc #sidehustle',
    shieldChecks: [
      { id: 's1', ruleName: 'Required @Mention', status: 'PASS', detail: '@biz2gig verified in caption body' },
      { id: 's2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: '#biz2gig #ugc #sidehustle matched' },
      { id: 's3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-May 18 upload window enforced' },
      { id: 's4', ruleName: 'Watermark & Safe Zone', status: 'PASS', detail: 'Clean 9:16 export · zero third-party logos' },
    ],
  },
  'gta-6-x-foltyn': {
    presetKey: 'gta-6-x-foltyn',
    budgetPercent: 84,
    budgetDollars: 29400,
    budgetRemaining: '$29,400',
    cutoffDate: 'Post-May 14 Uploads',
    requiredMention: '@foltyn',
    mandatoryHashtags: '#gta6 #foltyn #gaming',
    opportunityScore: 95,
    opportunityLabel: 'High Velocity',
    peakVelocityLabel: '+248.6K views/day',
    velocityChart: buildVelocityChartPoints([29500, 142000, 88400, 118900, 214500, 189000, 248600], 2.5),
    topClips: [
      {
        rank: '#1',
        platform: 'YouTube Shorts',
        handle: '@foltyn',
        views: '1,940,000',
        velocity: '248.6K/day',
        estPayout: '$4,850.00',
        xray: {
          hookFormula: '0.0s live reaction freeze-frame + Vice City map zoom',
          cutCadence: '1.3s avg cut',
          captionPlacement: 'Upper-mid center · dynamic word-by-word pulse',
        },
      },
      {
        rank: '#2',
        platform: 'TikTok',
        handle: '@vice_clipper',
        views: '1,280,500',
        velocity: '176.0K/day',
        estPayout: '$3,201.25',
        xray: {
          hookFormula: 'Hidden trailer detail circle + instant audio spike at 0.4s',
          cutCadence: '1.5s avg cut',
          captionPlacement: 'Center safe zone · bold condensed caps',
        },
      },
      {
        rank: '#3',
        platform: 'Instagram Reels',
        handle: '@lobby_moments',
        views: '865,200',
        velocity: '114.2K/day',
        estPayout: '$2,163.00',
        xray: {
          hookFormula: 'Facecam top / gameplay bottom 50-50 split + shock pause',
          cutCadence: '1.8s avg cut',
          captionPlacement: 'Seam line divider · black stroke outline',
        },
      },
      {
        rank: '#4',
        platform: 'TikTok',
        handle: '@speedrun_cuts',
        views: '612,900',
        velocity: '84.7K/day',
        estPayout: '$1,532.25',
        xray: {
          hookFormula: 'Countdown timer hook + rapid chaotic squad comms cut',
          cutCadence: '1.4s avg cut',
          captionPlacement: 'Lower-mid safe zone · speaker color coding',
        },
      },
      {
        rank: '#5',
        platform: 'YouTube Shorts',
        handle: '@pixel_bounty',
        views: '448,100',
        velocity: '64.0K/day',
        estPayout: '$1,120.25',
        xray: {
          hookFormula: 'Unfiltered hot-mic cold open before context title flashes',
          cutCadence: '1.9s avg cut',
          captionPlacement: 'Center-bottom above Shorts chrome',
        },
      },
    ],
    hooksPreview: [
      {
        id: 'fol-1',
        angle: 'Easter Egg Reveal',
        hookScript: 'Foltyn paused frame 412 of the GTA 6 drop and noticed the one clue everyone missed.',
        holdRate: '81.2% 3s hold',
        targetDuration: '19s cut',
      },
      {
        id: 'fol-2',
        angle: 'High-Energy Comms',
        hookScript: 'The exact second the lobby realized GTA 6 physics broke the entire challenge run.',
        holdRate: '77.5% 3s hold',
        targetDuration: '22s cut',
      },
      {
        id: 'fol-3',
        angle: 'Fast Comparison',
        hookScript: 'GTA 5 vs GTA 6 lighting side-by-side — watch Foltyn react when the skyline loads.',
        holdRate: '74.1% 3s hold',
        targetDuration: '16s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Split-Stack (Facecam + 4K Gameplay)',
      cutInterval: '1.3s - 1.7s',
      captionStyle: 'High-impact speaker colors · 120% pop keyframe',
      audioLayer: 'Normalized comms (-12 LUFS) + 180ms riser before peak',
      segments: [
        { window: '0.0 - 2.2s', label: 'Freeze Frame Hook', cue: 'Zoom + whoosh SFX', widthPct: 22 },
        { window: '2.2 - 12.8s', label: 'Escalating Comms', cue: 'Jump cuts every 1.4s', widthPct: 48 },
        { window: '12.8 - 19.0s', label: 'Payoff + Loop', cue: 'Hard cut to frame 1', widthPct: 30 },
      ],
    },
    shieldScore: 99,
    shieldSampleCaption: 'Wait until @foltyn sees the shoreline render detail #gta6 #foltyn #gaming',
    shieldChecks: [
      { id: 'f1', ruleName: 'Required @Mention', status: 'PASS', detail: '@foltyn tagged cleanly in post caption' },
      { id: 'f2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: '#gta6 #foltyn #gaming validated' },
      { id: 'f3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-May 14 timestamp verified' },
      { id: 'f4', ruleName: 'Audio & Resolution', status: 'PASS', detail: '60fps vertical render · synced comms' },
    ],
  },
  'tom-segura-preposterous': {
    presetKey: 'tom-segura-preposterous',
    budgetPercent: 74,
    budgetDollars: 18400,
    budgetRemaining: '$18,400',
    cutoffDate: 'Post-May 08 Uploads',
    requiredMention: '@tomsegura',
    mandatoryHashtags: '#preposterous #comedy #podcast',
    opportunityScore: 92,
    opportunityLabel: 'High Velocity',
    peakVelocityLabel: '+168.4K views/day',
    velocityChart: buildVelocityChartPoints([38200, 44900, 52100, 146800, 118400, 141200, 168400], 2.0),
    topClips: [
      {
        rank: '#1',
        platform: 'TikTok',
        handle: '@tomsegura',
        views: '1,420,500',
        velocity: '168.4K/day',
        estPayout: '$2,841.00',
        xray: {
          hookFormula: 'Deadpan mid-sentence setup + immediate audience laugh cue',
          cutCadence: '2.1s avg cut',
          captionPlacement: 'Lower-center chest level · yellow/white punchline shift',
        },
      },
      {
        rank: '#2',
        platform: 'YouTube Shorts',
        handle: '@daily_pods',
        views: '890,200',
        velocity: '104.9K/day',
        estPayout: '$1,780.40',
        xray: {
          hookFormula: '2-camera podcast reaction cut within first 1.6 seconds',
          cutCadence: '2.3s avg cut',
          captionPlacement: 'Below chin safe zone · clean serif/sans contrast',
        },
      },
      {
        rank: '#3',
        platform: 'Instagram Reels',
        handle: '@clip_house',
        views: '614,800',
        velocity: '79.8K/day',
        estPayout: '$1,229.60',
        xray: {
          hookFormula: 'On-screen context banner + cold-open punchline tease',
          cutCadence: '2.0s avg cut',
          captionPlacement: 'Upper banner + lower dialogue subtitles',
        },
      },
      {
        rank: '#4',
        platform: 'TikTok',
        handle: '@midnight_edits',
        views: '482,100',
        velocity: '63.3K/day',
        estPayout: '$964.20',
        xray: {
          hookFormula: 'Micro zoom-in on eyebrow raise before delivery pause',
          cutCadence: '2.4s avg cut',
          captionPlacement: 'Center-lower · timed strictly to breath pauses',
        },
      },
      {
        rank: '#5',
        platform: 'YouTube Shorts',
        handle: '@frame_vault',
        views: '319,400',
        velocity: '45.6K/day',
        estPayout: '$638.80',
        xray: {
          hookFormula: 'Rapid back-and-forth host banter without dead air',
          cutCadence: '1.9s avg cut',
          captionPlacement: 'Alternating speaker label + clean bottom caption',
        },
      },
    ],
    hooksPreview: [
      {
        id: 'ts-1',
        angle: 'Cold Open Story',
        hookScript: 'My wife asked one innocent question at dinner and accidentally started a three-year feud.',
        holdRate: '79.1% 3s hold',
        targetDuration: '28s cut',
      },
      {
        id: 'ts-2',
        angle: 'Host Reaction',
        hookScript: 'Watch the exact moment the co-host realized Tom was not joking about the airport incident.',
        holdRate: '73.4% 3s hold',
        targetDuration: '25s cut',
      },
      {
        id: 'ts-3',
        angle: 'One-Liner Setup',
        hookScript: 'Nobody talks about how weird hotels get after 11 PM — until you read this rule.',
        holdRate: '70.2% 3s hold',
        targetDuration: '22s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Dynamic Speaker Crop',
      cutInterval: '2.0s - 2.4s (Breath-Trimmed)',
      captionStyle: 'Clean studio white · Gold highlight on punchline word',
      audioLayer: 'Tight silence trim (<120ms gaps) + room crowd bed',
      segments: [
        { window: '0.0 - 3.0s', label: 'Setup Line', cue: 'Tight close-up crop', widthPct: 26 },
        { window: '3.0 - 18.0s', label: 'Story Escalation', cue: 'Alternate angle every beat', widthPct: 49 },
        { window: '18.0 - 26.0s', label: 'Punchline Drop', cue: 'Cut cleanly on laugh peak', widthPct: 25 },
      ],
    },
    shieldScore: 97,
    shieldSampleCaption: 'The dinner table story @tomsegura could barely finish #preposterous #comedy #podcast',
    shieldChecks: [
      { id: 't1', ruleName: 'Required @Mention', status: 'PASS', detail: '@tomsegura included at natural cadence' },
      { id: 't2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: '#preposterous #comedy #podcast verified' },
      { id: 't3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-May 08 release rule satisfied' },
      { id: 't4', ruleName: 'Subtitle Safe Margin', status: 'PASS', detail: 'Subtitles clear of right-edge UI icons' },
    ],
  },
  'creator-podcast-highlights': {
    presetKey: 'creator-podcast-highlights',
    budgetPercent: 62,
    budgetDollars: 9300,
    budgetRemaining: '$9,300',
    cutoffDate: 'Post-May 11 Uploads',
    requiredMention: '@creatoreconomy',
    mandatoryHashtags: '#creator #whop #clipping',
    opportunityScore: 88,
    opportunityLabel: 'Steady Scale',
    peakVelocityLabel: '+134.8K views/day',
    velocityChart: buildVelocityChartPoints([19500, 26400, 38900, 61200, 88700, 112400, 134800], 1.5),
    topClips: [
      {
        rank: '#1',
        platform: 'YouTube Shorts',
        handle: '@creatoreconomy',
        views: '1,105,000',
        velocity: '134.8K/day',
        estPayout: '$1,657.50',
        xray: {
          hookFormula: 'Exact dollar metric on screen at 0.2s + founder thesis line',
          cutCadence: '1.8s avg cut',
          captionPlacement: 'Upper third metric tag + mid-lower dialogue',
        },
      },
      {
        rank: '#2',
        platform: 'Instagram Reels',
        handle: '@alpha_snippets',
        views: '742,800',
        velocity: '92.4K/day',
        estPayout: '$1,114.20',
        xray: {
          hookFormula: 'Contrarian opening question paired with notepad B-roll',
          cutCadence: '2.0s avg cut',
          captionPlacement: 'Center safe zone · medium-weight geometric font',
        },
      },
      {
        rank: '#3',
        platform: 'TikTok',
        handle: '@pod_distilled',
        views: '530,400',
        velocity: '71.2K/day',
        estPayout: '$795.60',
        xray: {
          hookFormula: '3-bullet takeaway overlay anchored to mic shot',
          cutCadence: '2.2s avg cut',
          captionPlacement: 'Top header pill + clean lower third',
        },
      },
      {
        rank: '#4',
        platform: 'YouTube Shorts',
        handle: '@minute_signal',
        views: '398,000',
        velocity: '52.8K/day',
        estPayout: '$597.00',
        xray: {
          hookFormula: 'Rapid Q&A jump cut removing all filler phrases',
          cutCadence: '1.7s avg cut',
          captionPlacement: 'Mid-screen centered · tight kerning',
        },
      },
      {
        rank: '#5',
        platform: 'TikTok',
        handle: '@desk_cutdowns',
        views: '286,500',
        velocity: '41.0K/day',
        estPayout: '$429.75',
        xray: {
          hookFormula: 'Chart pop-up overlay backing up guest retention claim',
          cutCadence: '2.1s avg cut',
          captionPlacement: 'Lower safe zone below graphic callout',
        },
      },
    ],
    hooksPreview: [
      {
        id: 'ce-1',
        angle: 'Revenue Breakdown',
        hookScript: 'How solo clippers clear $4K months on Whop without ever showing their face on camera.',
        holdRate: '74.8% 3s hold',
        targetDuration: '23s cut',
      },
      {
        id: 'ce-2',
        angle: 'Playbook Secret',
        hookScript: 'Every top 1% clipping page steals this exact 3-second framing trick from podcasts.',
        holdRate: '70.5% 3s hold',
        targetDuration: '20s cut',
      },
      {
        id: 'ce-3',
        angle: 'Myth Bust',
        hookScript: 'You do not need 100K followers for CPM payouts — watch how retention triggers distribution.',
        holdRate: '67.9% 3s hold',
        targetDuration: '26s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Podcast Studio Crop',
      cutInterval: '1.8s - 2.2s',
      captionStyle: 'Clean studio slate · Emerald number highlights',
      audioLayer: 'Broadcast EQ voice boost + subtle sub-bass transition',
      segments: [
        { window: '0.0 - 2.6s', label: 'Thesis + Metric', cue: 'Animated number pop', widthPct: 24 },
        { window: '2.6 - 15.0s', label: 'Framework Walkthrough', cue: 'B-roll + host switch', widthPct: 48 },
        { window: '15.0 - 23.0s', label: 'Actionable Takeaway', cue: 'Loop back to opener', widthPct: 28 },
      ],
    },
    shieldScore: 96,
    shieldSampleCaption: 'Why retention beats follower count on Content Rewards @creatoreconomy #creator #whop #clipping',
    shieldChecks: [
      { id: 'c1', ruleName: 'Required @Mention', status: 'PASS', detail: '@creatoreconomy verified in description' },
      { id: 'c2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: '#creator #whop #clipping present' },
      { id: 'c3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-May 11 window compliant' },
      { id: 'c4', ruleName: 'Attribution & Clean Cut', status: 'PASS', detail: 'Full spoken context preserved' },
    ],
  },
  'kai-cenat-marathon': {
    presetKey: 'kai-cenat-marathon',
    budgetPercent: 49,
    budgetDollars: 14700,
    budgetRemaining: '$14,700',
    cutoffDate: 'Post-May 16 Uploads',
    requiredMention: '@kaicenat',
    mandatoryHashtags: '#kaicenat #amp #streamclips',
    opportunityScore: 94,
    opportunityLabel: 'Fast Burn',
    peakVelocityLabel: '+284.0K views/day',
    velocityChart: buildVelocityChartPoints([84000, 122000, 265000, 198000, 224000, 251000, 284000], 2.25),
    topClips: [
      {
        rank: '#1',
        platform: 'TikTok',
        handle: '@kaicenat',
        views: '2,310,000',
        velocity: '284.0K/day',
        estPayout: '$5,197.50',
        xray: {
          hookFormula: '0.0s door burst entry + chat replay overlay scrolling fast',
          cutCadence: '1.2s avg cut',
          captionPlacement: 'Mid-center kinetic captions · 125% scale bounce',
        },
      },
      {
        rank: '#2',
        platform: 'YouTube Shorts',
        handle: '@marathon_cuts',
        views: '1,540,200',
        velocity: '192.5K/day',
        estPayout: '$3,465.45',
        xray: {
          hookFormula: 'Live timer watermark + unscripted guest walk-in freeze frame',
          cutCadence: '1.4s avg cut',
          captionPlacement: 'Upper third title + lower synchronized speech',
        },
      },
      {
        rank: '#3',
        platform: 'Instagram Reels',
        handle: '@stream_pulse',
        views: '980,400',
        velocity: '124.8K/day',
        estPayout: '$2,205.90',
        xray: {
          hookFormula: 'Audio gain duck + rapid 3-angle room reaction stitch',
          cutCadence: '1.5s avg cut',
          captionPlacement: 'Centered bold sans with dark pill backdrop',
        },
      },
      {
        rank: '#4',
        platform: 'TikTok',
        handle: '@latenight_vods',
        views: '710,000',
        velocity: '91.2K/day',
        estPayout: '$1,597.50',
        xray: {
          hookFormula: '3-second countdown before challenge penalty triggers',
          cutCadence: '1.6s avg cut',
          captionPlacement: 'Lower-center safe zone',
        },
      },
      {
        rank: '#5',
        platform: 'YouTube Shorts',
        handle: '@hook_radar',
        views: '528,600',
        velocity: '68.4K/day',
        estPayout: '$1,189.35',
        xray: {
          hookFormula: 'Chat callout highlight synced to laugh reaction beat',
          cutCadence: '1.7s avg cut',
          captionPlacement: 'Center frame · dual-speaker color split',
        },
      },
    ],
    hooksPreview: [
      {
        id: 'kc-1',
        angle: 'Unscripted Chaos',
        hookScript: 'Hour 94 of the subathon and nobody in the room expected who walked through the door.',
        holdRate: '83.0% 3s hold',
        targetDuration: '17s cut',
      },
      {
        id: 'kc-2',
        angle: 'Chat Reaction',
        hookScript: 'Watch Twitch chat crash out the millisecond Kai misses the final challenge jump.',
        holdRate: '76.9% 3s hold',
        targetDuration: '15s cut',
      },
      {
        id: 'kc-3',
        angle: 'Guest Moment',
        hookScript: 'Three seconds into the surprise visit and the entire studio lost control.',
        holdRate: '73.2% 3s hold',
        targetDuration: '20s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Stream Crop + Chat Strip',
      cutInterval: '1.2s - 1.5s',
      captionStyle: 'High-energy pop captions · Zero frame dead air',
      audioLayer: 'Peak-limited scream protection (-11 LUFS)',
      segments: [
        { window: '0.0 - 2.0s', label: 'Impact Opener', cue: 'Instant sound + zoom', widthPct: 22 },
        { window: '2.0 - 11.0s', label: 'Room Escalation', cue: 'Chat overlay reaction', widthPct: 46 },
        { window: '11.0 - 17.0s', label: 'Cliffhanger Cut', cue: 'Cut right on peak beat', widthPct: 32 },
      ],
    },
    shieldScore: 95,
    shieldSampleCaption: 'Hour 94 chaos did not slow down once @kaicenat #kaicenat #amp #streamclips',
    shieldChecks: [
      { id: 'k1', ruleName: 'Required @Mention', status: 'PASS', detail: '@kaicenat tagged cleanly' },
      { id: 'k2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: '#kaicenat #amp #streamclips verified' },
      { id: 'k3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-May 16 marathon clip window' },
      { id: 'k4', ruleName: 'Budget Burn Guard', status: 'PASS', detail: '49% pool remaining — high priority' },
    ],
  },
  'impaulsive-guest-clips': {
    presetKey: 'impaulsive-guest-clips',
    budgetPercent: 68,
    budgetDollars: 11900,
    budgetRemaining: '$11,900',
    cutoffDate: 'Post-May 12 Uploads',
    requiredMention: '@impaulsive',
    mandatoryHashtags: '#impaulsive #podcast #guestclips',
    opportunityScore: 89,
    opportunityLabel: 'High Velocity',
    peakVelocityLabel: '+151.4K views/day',
    velocityChart: buildVelocityChartPoints([31000, 68400, 54200, 79500, 128000, 106400, 151400], 1.75),
    topClips: [
      {
        rank: '#1',
        platform: 'YouTube Shorts',
        handle: '@impaulsive',
        views: '1,180,000',
        velocity: '151.4K/day',
        estPayout: '$2,065.00',
        xray: {
          hookFormula: 'Direct guest confession cold open + rapid co-host eyebrow cut',
          cutCadence: '1.9s avg cut',
          captionPlacement: 'Centered chest level · clean tracking',
        },
      },
      {
        rank: '#2',
        platform: 'TikTok',
        handle: '@tabletalk_edits',
        views: '842,000',
        velocity: '102.5K/day',
        estPayout: '$1,473.50',
        xray: {
          hookFormula: '2-word question banner + instant table mic slap sync',
          cutCadence: '2.0s avg cut',
          captionPlacement: 'Upper banner + lower dialogue track',
        },
      },
      {
        rank: '#3',
        platform: 'Instagram Reels',
        handle: '@guest_reacts',
        views: '594,200',
        velocity: '74.1K/day',
        estPayout: '$1,039.85',
        xray: {
          hookFormula: 'Close-up crop shift during silent 0.6s tension beat',
          cutCadence: '2.2s avg cut',
          captionPlacement: 'Mid-lower third · dual speaker colors',
        },
      },
      {
        rank: '#4',
        platform: 'TikTok',
        handle: '@clip_matrix',
        views: '416,800',
        velocity: '55.9K/day',
        estPayout: '$729.40',
        xray: {
          hookFormula: 'Fact-check card pop-up at 2.1s reinforcing guest claim',
          cutCadence: '2.1s avg cut',
          captionPlacement: 'Lower safe zone beneath card',
        },
      },
      {
        rank: '#5',
        platform: 'YouTube Shorts',
        handle: '@shortform_ops',
        views: '309,500',
        velocity: '42.3K/day',
        estPayout: '$541.63',
        xray: {
          hookFormula: 'Trimmed debate exchange keeping back-and-forth under 18s',
          cutCadence: '1.8s avg cut',
          captionPlacement: 'Center safe zone',
        },
      },
    ],
    hooksPreview: [
      {
        id: 'imp-1',
        angle: 'Unfiltered Debate',
        hookScript: 'He named the exact contract clause that nearly ended the entire fight card.',
        holdRate: '75.6% 3s hold',
        targetDuration: '24s cut',
      },
      {
        id: 'imp-2',
        angle: 'Studio Reaction',
        hookScript: 'Nobody at the table expected the guest to pull out receipts mid-interview.',
        holdRate: '71.9% 3s hold',
        targetDuration: '21s cut',
      },
      {
        id: 'imp-3',
        angle: 'Behind the Scenes',
        hookScript: 'What actually happened backstage 10 minutes before cameras went live.',
        holdRate: '68.4% 3s hold',
        targetDuration: '27s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Multi-Cam Switcher',
      cutInterval: '1.8s - 2.2s',
      captionStyle: 'Clean studio white + red/emerald emphasis',
      audioLayer: 'Tight dialogue de-reverb + punch bass hit on reveal',
      segments: [
        { window: '0.0 - 2.8s', label: 'Reveal Claim', cue: 'Tight guest closeup', widthPct: 25 },
        { window: '2.8 - 16.5s', label: 'Table Debate', cue: 'Cut on speaker interrupt', widthPct: 48 },
        { window: '16.5 - 24.0s', label: 'Mic Drop Finish', cue: 'Hold 0.4s silent reaction', widthPct: 27 },
      ],
    },
    shieldScore: 97,
    shieldSampleCaption: 'The contract reveal nobody saw coming on @impaulsive #impaulsive #podcast #guestclips',
    shieldChecks: [
      { id: 'i1', ruleName: 'Required @Mention', status: 'PASS', detail: '@impaulsive tagged properly' },
      { id: 'i2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: '#impaulsive #podcast #guestclips present' },
      { id: 'i3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-May 12 release validated' },
      { id: 'i4', ruleName: 'Audio Clarity Check', status: 'PASS', detail: 'No overlapping host audio clipping' },
    ],
  },
  'danny-kim': {
    presetKey: 'danny-kim',
    budgetPercent: 81,
    budgetDollars: 16200,
    budgetRemaining: '$16,200',
    cutoffDate: 'Post-May 15 Uploads',
    requiredMention: '@dannykim',
    mandatoryHashtags: '#dannykim #lifestyle #reels',
    opportunityScore: 90,
    opportunityLabel: 'Rising Breakout',
    peakVelocityLabel: '+158.9K views/day',
    velocityChart: buildVelocityChartPoints([14200, 21800, 34600, 48200, 72500, 121400, 158900], 0.5),
    topClips: [
      {
        rank: '#1',
        platform: 'TikTok',
        handle: '@dannykim',
        views: '1,290,000',
        velocity: '158.9K/day',
        estPayout: '$645.00',
        xray: {
          hookFormula: '0.0s candid street-walk opener + fast city motion blur cut',
          cutCadence: '1.5s avg cut',
          captionPlacement: 'Upper-center clean sans · low visual clutter',
        },
      },
      {
        rank: '#2',
        platform: 'Instagram Reels',
        handle: '@dannykim_cuts',
        views: '845,300',
        velocity: '108.4K/day',
        estPayout: '$422.65',
        xray: {
          hookFormula: 'First-frame text hook challenging everyday spending habits',
          cutCadence: '1.8s avg cut',
          captionPlacement: 'Center-lower safe zone · soft drop shadow',
        },
      },
      {
        rank: '#3',
        platform: 'YouTube Shorts',
        handle: '@nyc_day_cuts',
        views: '592,000',
        velocity: '76.1K/day',
        estPayout: '$296.00',
        xray: {
          hookFormula: 'Day-in-the-life timestamp stamp synced to espresso shot cut',
          cutCadence: '1.6s avg cut',
          captionPlacement: 'Top corner time pill + lower captions',
        },
      },
      {
        rank: '#4',
        platform: 'TikTok',
        handle: '@routine_reels',
        views: '418,900',
        velocity: '54.2K/day',
        estPayout: '$209.45',
        xray: {
          hookFormula: 'Split-screen expectation vs reality cut at 1.9 seconds',
          cutCadence: '2.0s avg cut',
          captionPlacement: 'Centered divider line',
        },
      },
      {
        rank: '#5',
        platform: 'Instagram Reels',
        handle: '@minimal_edits',
        views: '295,600',
        velocity: '39.8K/day',
        estPayout: '$147.80',
        xray: {
          hookFormula: 'Crisp natural ambient audio + subtle film grain grading',
          cutCadence: '2.1s avg cut',
          captionPlacement: 'Lower-third clean subtitle',
        },
      },
    ],
    hooksPreview: [
      {
        id: 'dk-1',
        angle: 'Candid Perspective',
        hookScript: 'What nobody tells you about resetting your daily schedule in New York at 24.',
        holdRate: '74.2% 3s hold',
        targetDuration: '20s cut',
      },
      {
        id: 'dk-2',
        angle: 'Habit Switch',
        hookScript: 'I tracked every dollar for 7 days following Danny Kim’s morning rule — here is the math.',
        holdRate: '70.8% 3s hold',
        targetDuration: '18s cut',
      },
      {
        id: 'dk-3',
        angle: 'Fast Montage',
        hookScript: 'Three subtle mindset shifts hidden inside Danny’s latest studio vlog.',
        holdRate: '67.1% 3s hold',
        targetDuration: '22s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Cinematic Vlog Frame',
      cutInterval: '1.5s - 1.9s',
      captionStyle: 'Minimal Inter-style white subtitles · subtle blur backdrop',
      audioLayer: 'Crisp dialogue + warm lo-fi bed at -22 LUFS',
      segments: [
        { window: '0.0 - 2.5s', label: 'Motion Hook', cue: 'Match-cut stride frame', widthPct: 24 },
        { window: '2.5 - 12.5s', label: 'Story Rhythm', cue: 'Beat-synced B-roll', widthPct: 48 },
        { window: '12.5 - 19.0s', label: 'Clean Takeaway', cue: 'Loop final phrase', widthPct: 28 },
      ],
    },
    shieldScore: 98,
    shieldSampleCaption: 'Resetting the weekly routine with @dannykim #dannykim #lifestyle #reels',
    shieldChecks: [
      { id: 'd1', ruleName: 'Required @Mention', status: 'PASS', detail: '@dannykim placed cleanly in caption' },
      { id: 'd2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: '#dannykim #lifestyle #reels verified' },
      { id: 'd3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-May 15 launch window matched' },
      { id: 'd4', ruleName: '9:16 Visual Framing', status: 'PASS', detail: 'No pillarbox borders detected' },
    ],
  },
  'basic-clipping': {
    presetKey: 'basic-clipping',
    budgetPercent: 71,
    budgetDollars: 14200,
    budgetRemaining: '$14,200',
    cutoffDate: 'Post-May 10 Uploads',
    requiredMention: '@basicclipping',
    mandatoryHashtags: '#basicclipping #shorts #whop',
    opportunityScore: 87,
    opportunityLabel: 'Consistent Pool',
    peakVelocityLabel: '+121.6K views/day',
    velocityChart: buildVelocityChartPoints([24800, 51200, 46900, 88400, 74200, 104500, 121600], 1.0),
    topClips: [
      {
        rank: '#1',
        platform: 'YouTube Shorts',
        handle: '@basicclipping',
        views: '985,000',
        velocity: '121.6K/day',
        estPayout: '$985.00',
        xray: {
          hookFormula: 'Direct timeline screen recording + instant 0.3s pacing demo',
          cutCadence: '1.7s avg cut',
          captionPlacement: 'Upper third above timeline tracks',
        },
      },
      {
        rank: '#2',
        platform: 'TikTok',
        handle: '@clean_cutdowns',
        views: '694,100',
        velocity: '89.2K/day',
        estPayout: '$694.10',
        xray: {
          hookFormula: 'Before/after retention graph flash in first 1.5s',
          cutCadence: '1.9s avg cut',
          captionPlacement: 'Center safe frame · crisp white outline',
        },
      },
      {
        rank: '#3',
        platform: 'Instagram Reels',
        handle: '@frame_engine',
        views: '482,500',
        velocity: '64.0K/day',
        estPayout: '$482.50',
        xray: {
          hookFormula: '3-rule hook checklist animated one bullet per second',
          cutCadence: '2.0s avg cut',
          captionPlacement: 'Mid-screen clean card stack',
        },
      },
      {
        rank: '#4',
        platform: 'TikTok',
        handle: '@clip_cadence',
        views: '341,200',
        velocity: '47.5K/day',
        estPayout: '$341.20',
        xray: {
          hookFormula: 'Tight silence-trimmed monologue with keyphrase zoom',
          cutCadence: '1.8s avg cut',
          captionPlacement: 'Lower-center safe zone',
        },
      },
      {
        rank: '#5',
        platform: 'YouTube Shorts',
        handle: '@editor_desk',
        views: '264,800',
        velocity: '36.9K/day',
        estPayout: '$264.80',
        xray: {
          hookFormula: 'Side-by-side raw vs color-graded vertical export',
          cutCadence: '2.2s avg cut',
          captionPlacement: 'Bottom safe margin above controls',
        },
      },
    ],
    hooksPreview: [
      {
        id: 'bc-1',
        angle: 'Workflow Speed',
        hookScript: 'Why 80% of vertical clips die at second two — and the single trim that fixes completion rate.',
        holdRate: '73.5% 3s hold',
        targetDuration: '20s cut',
      },
      {
        id: 'bc-2',
        angle: 'Retention Audit',
        hookScript: 'Compare these two openings frame by frame — only one survives the first swipe.',
        holdRate: '69.8% 3s hold',
        targetDuration: '19s cut',
      },
      {
        id: 'bc-3',
        angle: 'Clean Output',
        hookScript: 'How to batch five compliant shorts in 25 minutes using strict caption safe zones.',
        holdRate: '66.4% 3s hold',
        targetDuration: '22s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Studio Reference',
      cutInterval: '1.7s - 2.0s',
      captionStyle: 'High-contrast sans-serif · 2-word rhythm',
      audioLayer: 'Tight J-cut transitions + soft click marker',
      segments: [
        { window: '0.0 - 2.4s', label: 'Visual Contrast', cue: 'Split screen reveal', widthPct: 23 },
        { window: '2.4 - 13.5s', label: 'Core Technique', cue: 'Tightly trimmed beats', widthPct: 49 },
        { window: '13.5 - 20.0s', label: 'Seamless Loop', cue: 'Match exit frame', widthPct: 28 },
      ],
    },
    shieldScore: 97,
    shieldSampleCaption: 'Fixing the 2-second swipe drop on vertical edits @basicclipping #basicclipping #shorts #whop',
    shieldChecks: [
      { id: 'bc1', ruleName: 'Required @Mention', status: 'PASS', detail: '@basicclipping verified' },
      { id: 'bc2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: '#basicclipping #shorts #whop verified' },
      { id: 'bc3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-May 10 uploads only' },
      { id: 'bc4', ruleName: 'Original Cut Check', status: 'PASS', detail: 'Zero reposted duplicate hashes' },
    ],
  },
  'jo-koy-comedy-special': {
    presetKey: 'jo-koy-comedy-special',
    budgetPercent: 76,
    budgetDollars: 15200,
    budgetRemaining: '$15,200',
    cutoffDate: 'Post-May 13 Uploads',
    requiredMention: '@jokoy',
    mandatoryHashtags: '#jokoy #comedy #standup',
    opportunityScore: 91,
    opportunityLabel: 'High Velocity',
    peakVelocityLabel: '+172.5K views/day',
    velocityChart: buildVelocityChartPoints([26400, 41200, 94500, 142000, 118500, 152000, 172500], 1.25),
    topClips: [
      {
        rank: '#1',
        platform: 'TikTok',
        handle: '@jokoy',
        views: '1,510,000',
        velocity: '172.5K/day',
        estPayout: '$1,887.50',
        xray: {
          hookFormula: 'Front-row crowd work eye contact + instant mic callback',
          cutCadence: '2.0s avg cut',
          captionPlacement: 'Lower-center waist level · expressive emphasis',
        },
      },
      {
        rank: '#2',
        platform: 'Instagram Reels',
        handle: '@standup_vault',
        views: '964,200',
        velocity: '118.4K/day',
        estPayout: '$1,205.25',
        xray: {
          hookFormula: '1.2s crowd gasp reaction spliced before punchline drop',
          cutCadence: '1.9s avg cut',
          captionPlacement: 'Center-lower · dual color for host vs audience',
        },
      },
      {
        rank: '#3',
        platform: 'YouTube Shorts',
        handle: '@special_moments',
        views: '682,000',
        velocity: '84.9K/day',
        estPayout: '$852.50',
        xray: {
          hookFormula: 'Top banner question setup + crisp stage lighting crop',
          cutCadence: '2.1s avg cut',
          captionPlacement: 'Top context bar + bottom dialogue lines',
        },
      },
      {
        rank: '#4',
        platform: 'TikTok',
        handle: '@theater_clips',
        views: '491,300',
        velocity: '62.8K/day',
        estPayout: '$614.13',
        xray: {
          hookFormula: 'Tight breath trim keeping physical comedy pacing snappy',
          cutCadence: '1.8s avg cut',
          captionPlacement: 'Lower third safe zone',
        },
      },
      {
        rank: '#5',
        platform: 'Instagram Reels',
        handle: '@laugh_loop',
        views: '338,700',
        velocity: '46.1K/day',
        estPayout: '$423.38',
        xray: {
          hookFormula: 'Audience burst-laugh cut into abrupt loop to frame 1',
          cutCadence: '2.2s avg cut',
          captionPlacement: 'Mid-lower centered captions',
        },
      },
    ],
    hooksPreview: [
      {
        id: 'jk-1',
        angle: 'Crowd Work Opener',
        hookScript: 'He asked one couple in the front row how long they were together and derailed the whole set.',
        holdRate: '78.9% 3s hold',
        targetDuration: '26s cut',
      },
      {
        id: 'jk-2',
        angle: 'Family Callback',
        hookScript: 'Wait for the impression at second twelve — the entire theater stood up.',
        holdRate: '74.1% 3s hold',
        targetDuration: '24s cut',
      },
      {
        id: 'jk-3',
        angle: 'Punchline Tease',
        hookScript: 'Every parent in the audience knew exactly what came next before he finished the sentence.',
        holdRate: '71.4% 3s hold',
        targetDuration: '21s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Stage + Audience Reaction Crop',
      cutInterval: '1.9s - 2.2s',
      captionStyle: 'Audience cues in emerald · Comic delivery in crisp white',
      audioLayer: 'Clean mic isolation + natural room applause tail',
      segments: [
        { window: '0.0 - 2.8s', label: 'Crowd Setup', cue: 'Quick audience reaction', widthPct: 24 },
        { window: '2.8 - 17.5s', label: 'Bit Build-Up', cue: 'Tight punch pacing', widthPct: 48 },
        { window: '17.5 - 25.0s', label: 'Encore Laugh', cue: 'Cut cleanly on peak', widthPct: 28 },
      ],
    },
    shieldScore: 98,
    shieldSampleCaption: 'Front row crowd work caught @jokoy completely off guard #jokoy #comedy #standup',
    shieldChecks: [
      { id: 'jk1', ruleName: 'Required @Mention', status: 'PASS', detail: '@jokoy tagged in caption' },
      { id: 'jk2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: '#jokoy #comedy #standup matched' },
      { id: 'jk3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-May 13 special window' },
      { id: 'jk4', ruleName: 'Caption Sync Check', status: 'PASS', detail: 'Zero clipped punchline subtitles' },
    ],
  },
  'gattouz-gta-1win': {
    presetKey: 'gattouz-gta-1win',
    budgetPercent: 66,
    budgetDollars: 13200,
    budgetRemaining: '$13,200',
    cutoffDate: 'Post-May 14 Uploads',
    requiredMention: '@gattouz',
    mandatoryHashtags: '#gtavi #gattouz #gaming',
    opportunityScore: 86,
    opportunityLabel: 'Active Velocity',
    peakVelocityLabel: '+143.7K views/day',
    velocityChart: buildVelocityChartPoints([22100, 39800, 58400, 49200, 96500, 131000, 143700], 0.35),
    topClips: [
      {
        rank: '#1',
        platform: 'TikTok',
        handle: '@gattouz',
        views: '1,140,000',
        velocity: '143.7K/day',
        estPayout: '$399.00',
        xray: {
          hookFormula: '0.0s stunt ramp launch + slow-mo apex pause at 1.4s',
          cutCadence: '1.4s avg cut',
          captionPlacement: 'Upper third bold text · zero HUD overlap',
        },
      },
      {
        rank: '#2',
        platform: 'YouTube Shorts',
        handle: '@vice_stunts',
        views: '782,400',
        velocity: '98.1K/day',
        estPayout: '$273.84',
        xray: {
          hookFormula: 'Split comparison camera angle + synced engine rev hit',
          cutCadence: '1.6s avg cut',
          captionPlacement: 'Center safe frame',
        },
      },
      {
        rank: '#3',
        platform: 'Instagram Reels',
        handle: '@gtavi_daily',
        views: '549,000',
        velocity: '71.4K/day',
        estPayout: '$192.15',
        xray: {
          hookFormula: 'Countdown badge to impossible landing challenge',
          cutCadence: '1.5s avg cut',
          captionPlacement: 'Lower-center clean sans',
        },
      },
      {
        rank: '#4',
        platform: 'TikTok',
        handle: '@lobby_highlights',
        views: '391,200',
        velocity: '53.0K/day',
        estPayout: '$136.92',
        xray: {
          hookFormula: 'Squad voice chat freakout synced to photo finish',
          cutCadence: '1.7s avg cut',
          captionPlacement: 'Mid-screen speaker labels',
        },
      },
      {
        rank: '#5',
        platform: 'YouTube Shorts',
        handle: '@arcade_cutdowns',
        views: '274,800',
        velocity: '38.2K/day',
        estPayout: '$96.18',
        xray: {
          hookFormula: 'Quick intro hook + replay angle from chase camera',
          cutCadence: '1.8s avg cut',
          captionPlacement: 'Bottom safe margin',
        },
      },
    ],
    hooksPreview: [
      {
        id: 'gt-1',
        angle: 'Clutch Physics',
        hookScript: 'One millimeter to the left and this entire custom challenge run resets to zero.',
        holdRate: '76.1% 3s hold',
        targetDuration: '18s cut',
      },
      {
        id: 'gt-2',
        angle: 'Creator Reaction',
        hookScript: 'Watch Gattouz’s facecam when the physics engine actually lands the rooftop transfer.',
        holdRate: '71.2% 3s hold',
        targetDuration: '20s cut',
      },
      {
        id: 'gt-3',
        angle: 'Fast Challenge',
        hookScript: 'Three custom builds, one rooftop gap — nobody cleared it until attempt 47.',
        holdRate: '68.7% 3s hold',
        targetDuration: '17s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Facecam Top + Gameplay Bottom',
      cutInterval: '1.4s - 1.7s',
      captionStyle: 'Clean athletic condensed · emerald keyframe pop',
      audioLayer: 'Game SFX ducked -6dB under voiceover comms',
      segments: [
        { window: '0.0 - 2.1s', label: 'Launch Frame', cue: 'Speed ramp 160%', widthPct: 22 },
        { window: '2.1 - 11.5s', label: 'Mid-Air Tension', cue: 'Slow-mo + comms cut', widthPct: 48 },
        { window: '11.5 - 18.0s', label: 'Landing Pop', cue: 'Replay angle loop', widthPct: 30 },
      ],
    },
    shieldScore: 96,
    shieldSampleCaption: 'Attempt 47 finally cleared the skyline transfer @gattouz #gtavi #gattouz #gaming',
    shieldChecks: [
      { id: 'gt1', ruleName: 'Required @Mention', status: 'PASS', detail: '@gattouz tagged cleanly' },
      { id: 'gt2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: '#gtavi #gattouz #gaming verified' },
      { id: 'gt3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-May 14 cutoff verified' },
      { id: 'gt4', ruleName: 'HUD Safe Framing', status: 'PASS', detail: 'All watermarks clear of center cut' },
    ],
  },
  'apexhabits-ugc': {
    presetKey: 'apexhabits-ugc',
    budgetPercent: 83,
    budgetDollars: 20750,
    budgetRemaining: '$20,750',
    cutoffDate: 'Post-May 17 Uploads',
    requiredMention: '@apexhabits',
    mandatoryHashtags: '#apexhabits #ugc #productivity',
    opportunityScore: 94,
    opportunityLabel: 'High CPM Tier',
    peakVelocityLabel: '+162.8K views/day',
    velocityChart: buildVelocityChartPoints([16500, 29400, 48200, 108600, 132000, 149500, 162800], 2.5),
    topClips: [
      {
        rank: '#1',
        platform: 'TikTok',
        handle: '@apexhabits',
        views: '1,380,000',
        velocity: '162.8K/day',
        estPayout: '$3,450.00',
        xray: {
          hookFormula: '0.0s streak widget tap + 3-hour focus desk timelapse',
          cutCadence: '1.6s avg cut',
          captionPlacement: 'Upper third above phone screen demo',
        },
      },
      {
        rank: '#2',
        platform: 'Instagram Reels',
        handle: '@deepwork_ugc',
        views: '912,400',
        velocity: '114.0K/day',
        estPayout: '$2,281.00',
        xray: {
          hookFormula: 'Relatable morning distraction callout + app blocker demo',
          cutCadence: '1.8s avg cut',
          captionPlacement: 'Center safe zone · crisp sans',
        },
      },
      {
        rank: '#3',
        platform: 'YouTube Shorts',
        handle: '@habit_engine',
        views: '628,000',
        velocity: '81.5K/day',
        estPayout: '$1,570.00',
        xray: {
          hookFormula: '21-day streak calendar progress bar animated cleanly',
          cutCadence: '2.0s avg cut',
          captionPlacement: 'Lower-mid clean subtitle',
        },
      },
      {
        rank: '#4',
        platform: 'TikTok',
        handle: '@focus_frames',
        views: '454,900',
        velocity: '60.4K/day',
        estPayout: '$1,137.25',
        xray: {
          hookFormula: 'POV desk reset + snappy phone macro recording',
          cutCadence: '1.7s avg cut',
          captionPlacement: 'Top safe margin',
        },
      },
      {
        rank: '#5',
        platform: 'Instagram Reels',
        handle: '@system_builders',
        views: '318,200',
        velocity: '44.6K/day',
        estPayout: '$795.50',
        xray: {
          hookFormula: '3-tab cleanup comparison with crisp sound effects',
          cutCadence: '1.9s avg cut',
          captionPlacement: 'Lower safe frame',
        },
      },
    ],
    hooksPreview: [
      {
        id: 'ah-1',
        angle: 'Habit Friction',
        hookScript: 'I deleted four productivity apps and kept one streak tracker — here is week three.',
        holdRate: '77.4% 3s hold',
        targetDuration: '20s cut',
      },
      {
        id: 'ah-2',
        angle: 'Screen Demo',
        hookScript: 'How a 90-second evening check-in inside ApexHabits fixes next-morning procrastination.',
        holdRate: '72.6% 3s hold',
        targetDuration: '22s cut',
      },
      {
        id: 'ah-3',
        angle: 'Desk Reset',
        hookScript: 'Three micro habits that cut my afternoon screen time in half.',
        holdRate: '69.3% 3s hold',
        targetDuration: '18s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Over-Shoulder + App UI Overlay',
      cutInterval: '1.6s - 1.9s',
      captionStyle: 'Clean studio white + emerald focus highlights',
      audioLayer: 'Close-mic voiceover + subtle mechanical key ticks',
      segments: [
        { window: '0.0 - 2.6s', label: 'Desk + Widget Tap', cue: 'Macro focus pull', widthPct: 24 },
        { window: '2.6 - 13.0s', label: 'Daily Loop Demo', cue: '3 UI feature cuts', widthPct: 48 },
        { window: '13.0 - 20.0s', label: 'Streak Payoff', cue: 'Clean app card loop', widthPct: 28 },
      ],
    },
    shieldScore: 99,
    shieldSampleCaption: 'Week three of the 90-second nightly reset inside @apexhabits #apexhabits #ugc #productivity',
    shieldChecks: [
      { id: 'ah1', ruleName: 'Required @Mention', status: 'PASS', detail: '@apexhabits tagged properly' },
      { id: 'ah2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: '#apexhabits #ugc #productivity present' },
      { id: 'ah3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-May 17 UGC window' },
      { id: 'ah4', ruleName: 'App UI Legibility', status: 'PASS', detail: 'High-contrast vertical crop verified' },
    ],
  },
};

function findCuratedPresetKey(item: Pick<PublicAuditFeedItem, 'campaignSlug' | 'campaignTitle'>): string | null {
  const slug = String(item.campaignSlug || '').toLowerCase().trim();
  if (slug && CURATED_PRESETS[slug]) return slug;

  const title = String(item.campaignTitle || '').toLowerCase();
  if (title.includes('biz2gig') || slug.includes('biz2gig')) return 'biz2gig-ugc-campaign';
  if (title.includes('foltyn') || slug.includes('foltyn')) return 'gta-6-x-foltyn';
  if (title.includes('segura') || title.includes('preposterous')) return 'tom-segura-preposterous';
  if (title.includes('creator economy') || title.includes('creator podcast')) return 'creator-podcast-highlights';
  if (title.includes('kai cenat')) return 'kai-cenat-marathon';
  if (title.includes('impaulsive')) return 'impaulsive-guest-clips';
  if (title.includes('danny kim')) return 'danny-kim';
  if (title.includes('basic clipping')) return 'basic-clipping';
  if (title.includes('jo koy')) return 'jo-koy-comedy-special';
  if (title.includes('gattouz')) return 'gattouz-gta-1win';
  if (title.includes('apexhabits')) return 'apexhabits-ugc';

  return null;
}

function extractCleanTitleWords(campaignTitle: string, campaignSlug: string): string[] {
  const strippedTitle = String(campaignTitle || '').replace(UUID_SEGMENT_REGEX, ' ');
  const rawTitleWords = strippedTitle
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !HEX_TOKEN_REGEX.test(w) && !hasHexHashToken(w));

  const meaningful = rawTitleWords.filter((w) => !GENERIC_TITLE_STOPWORDS.has(w));
  if (meaningful.length > 0) return meaningful;
  if (rawTitleWords.length > 0) return rawTitleWords;

  const slugWords = String(campaignSlug || '')
    .replace(UUID_SEGMENT_REGEX, ' ')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (w) =>
        w.length >= 2 &&
        !HEX_TOKEN_REGEX.test(w) &&
        !hasHexHashToken(w) &&
        !GENERIC_TITLE_STOPWORDS.has(w)
    );

  return slugWords.length > 0 ? slugWords : ['creator', 'studio'];
}

const DYNAMIC_CURVE_SHAPES: number[][] = [
  [18400, 34200, 92400, 68100, 114500, 146800, 179200],
  [41200, 38900, 56400, 128500, 102400, 149200, 168400],
  [15800, 24100, 33500, 52800, 89400, 134600, 188500],
  [32500, 89400, 62100, 78400, 141200, 118900, 162400],
  [21400, 29800, 44600, 51200, 69500, 124800, 174200],
];

export function parseVelocityMetric(raw: string): number {
  const num = parseFloat(String(raw || '').replace(/[^0-9.]/g, '')) || 0;
  if (/m/i.test(raw)) return num * 1000;
  return num;
}

export function getShowcaseDetailForItem(item: PublicAuditFeedItem): ShowcaseCampaignDetail {
  const presetKey = findCuratedPresetKey(item);
  if (presetKey && CURATED_PRESETS[presetKey]) {
    return CURATED_PRESETS[presetKey];
  }

  const cleanWords = extractCleanTitleWords(item.campaignTitle, item.campaignSlug);
  const primaryWord = cleanWords[0] || 'creator';
  const combinedSlug = cleanWords.slice(0, 2).join('') || 'creator';
  const mentionSlug = combinedSlug.slice(0, 18);
  const secondTag = cleanWords[1] ? `#${cleanWords[1]}` : '#shorts';

  const seedSource = `${item.campaignTitle || ''}:${mentionSlug}`;
  const seed = seedSource.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);

  const budgetPercent = 54 + (seed % 34);
  const budgetDollars = 9200 + (seed % 16) * 1150;
  const cpm = Math.max(0.5, item.cpmRate || 1.75);
  const baseViews = [1340000, 912000, 648000, 445000, 312000];
  const platforms = ['TikTok', 'YouTube Shorts', 'Instagram Reels', 'TikTok', 'YouTube Shorts'];
  const handles = [
    `@${mentionSlug}`,
    '@velocity_cuts',
    '@retention_lab',
    '@frame_bounty',
    '@shortform_desk',
  ];

  const xrays: ShowcaseClipXRay[] = [
    {
      hookFormula: '0.0s direct problem opener + visual proof frame',
      cutCadence: '1.6s avg cut',
      captionPlacement: 'Center-lower safe zone · 2-word bold pop',
    },
    {
      hookFormula: 'Split-screen reaction cut within first 1.5 seconds',
      cutCadence: '1.8s avg cut',
      captionPlacement: 'Upper third banner + synced speech',
    },
    {
      hookFormula: 'Tight silence-trimmed monologue with instant B-roll punch',
      cutCadence: '2.0s avg cut',
      captionPlacement: 'Mid-screen centered sans',
    },
    {
      hookFormula: 'Before/after visual metric card at 0.8s',
      cutCadence: '1.9s avg cut',
      captionPlacement: 'Lower safe zone beneath card',
    },
    {
      hookFormula: 'Loop-cut ending tying back seamlessly to opening frame',
      cutCadence: '2.1s avg cut',
      captionPlacement: 'Bottom safe margin above UI controls',
    },
  ];

  const shape = DYNAMIC_CURVE_SHAPES[seed % DYNAMIC_CURVE_SHAPES.length];
  const velocityChart = buildVelocityChartPoints(shape, cpm);
  const peakViewsPerDay = velocityChart[velocityChart.length - 1]?.value || 142000;

  const topClips: ShowcaseClipRow[] = baseViews.map((views, idx) => {
    const scaled = views + ((seed * (idx + 3)) % 95) * 1000;
    const velocity = `${(scaled / 9800).toFixed(1)}K/day`;
    const payout = ((scaled / 1000) * cpm).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return {
      rank: `#${idx + 1}`,
      platform: platforms[idx],
      handle: handles[idx],
      views: scaled.toLocaleString('en-US'),
      velocity,
      estPayout: `$${payout}`,
      xray: xrays[idx],
    };
  });

  const opportunityScore = 84 + (seed % 13);
  const requiredMention = `@${mentionSlug}`;
  const mandatoryHashtags = `#${mentionSlug} ${secondTag} #whop`;

  return {
    presetKey: mentionSlug,
    budgetPercent,
    budgetDollars,
    budgetRemaining: `$${budgetDollars.toLocaleString('en-US')}`,
    cutoffDate: 'Post-Launch Uploads',
    requiredMention,
    mandatoryHashtags,
    opportunityScore,
    opportunityLabel: opportunityScore >= 90 ? 'High Velocity' : 'Strong Momentum',
    peakVelocityLabel: `+${(peakViewsPerDay / 1000).toFixed(1)}K views/day`,
    velocityChart,
    topClips,
    hooksPreview: [
      {
        id: `${mentionSlug}-h1`,
        angle: 'Proof Opener',
        hookScript: `How top ${primaryWord} clippers structure the first 2.5 seconds for maximum watch-through.`,
        holdRate: '75.2% 3s hold',
        targetDuration: '20s cut',
      },
      {
        id: `${mentionSlug}-h2`,
        angle: 'Contrarian Take',
        hookScript: `Stop burying the payoff at second fifteen — flip the ${primaryWord} clip structure upside down.`,
        holdRate: '71.0% 3s hold',
        targetDuration: '18s cut',
      },
      {
        id: `${mentionSlug}-h3`,
        angle: 'Fast Context',
        hookScript: `Three micro cuts inside ${item.campaignTitle || 'this campaign'} that hold viewer attention to 100%.`,
        holdRate: '68.4% 3s hold',
        targetDuration: '22s cut',
      },
    ],
    capCutBlueprint: {
      aspectRatio: '9:16 Vertical Studio Spec',
      cutInterval: '1.6s - 2.0s',
      captionStyle: 'High-contrast sans · 2-3 words max per beat',
      audioLayer: 'Normalized speech (-14 LUFS) + clean beat marker',
      segments: [
        { window: '0.0 - 2.5s', label: 'Immediate Hook', cue: 'Tight zoom + bold caption', widthPct: 24 },
        { window: '2.5 - 13.5s', label: 'Core Story Beats', cue: 'Alternate cuts every 1.8s', widthPct: 48 },
        { window: '13.5 - 20.0s', label: 'Loop Finish', cue: 'Seamless audio bridge', widthPct: 28 },
      ],
    },
    shieldScore: 97,
    shieldSampleCaption: `Verified vertical cut for ${requiredMention} ${mandatoryHashtags}`,
    shieldChecks: [
      { id: 'dyn-1', ruleName: 'Required @Mention', status: 'PASS', detail: `${requiredMention} detected in caption` },
      { id: 'dyn-2', ruleName: 'Mandatory #Hashtags', status: 'PASS', detail: `${mandatoryHashtags} verified` },
      { id: 'dyn-3', ruleName: 'Upload Date Cutoff', status: 'LOCKED', detail: 'Post-launch timestamp enforced' },
      { id: 'dyn-4', ruleName: 'Format & Safe Zone', status: 'PASS', detail: '9:16 clean cut · zero watermark overlap' },
    ],
  };
}

export function buildCuratedAuditFallback(): PublicAuditFeedItem[] {
  const now = Date.now();
  return [
    {
      id: 'curated_biz2gig',
      campaignSlug: 'biz2gig-ugc-campaign',
      campaignTitle: 'Biz2Gig UGC Campaign',
      campaignUrl: 'https://contentrewards.com/c/campaigns/biz2gig-ugc-campaign',
      cpmRate: 2.0,
      rulesCount: 12,
      analyzedAt: new Date(now - 2 * 60 * 1000).toISOString(),
      isFeatured: true,
      maskedUser: 'd****',
      actionType: 'audited',
    },
    {
      id: 'curated_foltyn',
      campaignSlug: 'gta-6-x-foltyn',
      campaignTitle: 'GTA 6 x Foltyn',
      campaignUrl: 'https://contentrewards.com/c/campaigns/gta-6-x-foltyn',
      cpmRate: 2.5,
      rulesCount: 8,
      analyzedAt: new Date(now - 6 * 60 * 1000).toISOString(),
      isFeatured: true,
      maskedUser: 'k****',
      actionType: 'audited',
    },
    {
      id: 'curated_segura',
      campaignSlug: 'tom-segura-preposterous',
      campaignTitle: 'Tom Segura Preposterous',
      campaignUrl: 'https://contentrewards.com/c/campaigns/tom-segura-preposterous',
      cpmRate: 2.0,
      rulesCount: 9,
      analyzedAt: new Date(now - 11 * 60 * 1000).toISOString(),
      isFeatured: true,
      maskedUser: 'o****',
      actionType: 'audited',
    },
    {
      id: 'curated_payout_1',
      campaignSlug: 'tom-segura-preposterous',
      campaignTitle: 'Tom Segura Preposterous',
      campaignUrl: 'https://contentrewards.com/c/campaigns/tom-segura-preposterous',
      cpmRate: 2.0,
      rulesCount: 9,
      analyzedAt: new Date(now - 15 * 60 * 1000).toISOString(),
      isFeatured: false,
      maskedUser: 'm****',
      actionType: 'tracked_payout',
      payoutAmount: 142.0,
    },
    {
      id: 'curated_podcast',
      campaignSlug: 'creator-podcast-highlights',
      campaignTitle: 'Creator Economy Podcast',
      campaignUrl: 'https://contentrewards.com/c/campaigns/creator-podcast-highlights',
      cpmRate: 1.5,
      rulesCount: 6,
      analyzedAt: new Date(now - 19 * 60 * 1000).toISOString(),
      isFeatured: false,
      maskedUser: 'e****',
      actionType: 'audited',
    },
    {
      id: 'curated_payout_2',
      campaignSlug: 'gta-6-x-foltyn',
      campaignTitle: 'GTA 6 x Foltyn',
      campaignUrl: 'https://contentrewards.com/c/campaigns/gta-6-x-foltyn',
      cpmRate: 2.5,
      rulesCount: 8,
      analyzedAt: new Date(now - 27 * 60 * 1000).toISOString(),
      isFeatured: false,
      maskedUser: 'a****',
      actionType: 'tracked_payout',
      payoutAmount: 88.5,
    },
    {
      id: 'curated_kai',
      campaignSlug: 'kai-cenat-marathon',
      campaignTitle: 'Kai Cenat Stream Marathon',
      campaignUrl: 'https://contentrewards.com/c/campaigns/kai-cenat-marathon',
      cpmRate: 2.25,
      rulesCount: 7,
      analyzedAt: new Date(now - 34 * 60 * 1000).toISOString(),
      isFeatured: false,
      maskedUser: 'r****',
      actionType: 'audited',
    },
    {
      id: 'curated_impaulsive',
      campaignSlug: 'impaulsive-guest-clips',
      campaignTitle: 'Impaulsive Guest Clips',
      campaignUrl: 'https://contentrewards.com/c/campaigns/impaulsive-guest-clips',
      cpmRate: 1.75,
      rulesCount: 8,
      analyzedAt: new Date(now - 51 * 60 * 1000).toISOString(),
      isFeatured: false,
      maskedUser: 'j****',
      actionType: 'audited',
    },
  ];
}
