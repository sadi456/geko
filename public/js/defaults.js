// Default settings for a fresh Geko board. Everything here can be changed on the Settings page.

export const PALETTE = ['#16a34a', '#111111', '#f1f1f4', '#2563eb', '#dc2626', '#f59e0b', '#7c3aed', '#0891b2'];

/** Text colour that reads on a given panel colour. */
export function inkFor(hex) {
  const m = String(hex || '').replace('#', '').match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return '#ffffff';
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.6 ? '#1b1037' : '#ffffff';
}

/** Default tile positions on a 5-column x 6-row grid (for up to 4 teams). */
export function defaultLayout() {
  return [
    { id: 'team-0', type: 'team', ref: 0, col: 1, row: 1, w: 1, h: 3, show: true },
    { id: 'team-1', type: 'team', ref: 1, col: 2, row: 1, w: 1, h: 3, show: true },
    { id: 'team-2', type: 'team', ref: 2, col: 1, row: 4, w: 1, h: 3, show: true },
    { id: 'team-3', type: 'team', ref: 3, col: 2, row: 4, w: 1, h: 3, show: true },
    { id: 'winner', type: 'winner', col: 3, row: 1, w: 1, h: 1, show: true },
    { id: 'award-0', type: 'award', ref: 0, col: 3, row: 2, w: 1, h: 1, show: true },
    { id: 'award-1', type: 'award', ref: 1, col: 3, row: 3, w: 1, h: 1, show: true },
    { id: 'award-2', type: 'award', ref: 2, col: 3, row: 4, w: 1, h: 1, show: true },
    { id: 'award-3', type: 'award', ref: 3, col: 3, row: 5, w: 1, h: 1, show: true },
    { id: 'award-4', type: 'award', ref: 4, col: 3, row: 6, w: 1, h: 1, show: true },
    { id: 'teams', type: 'teams', col: 4, row: 1, w: 1, h: 2, show: true },
    { id: 'bottom', type: 'bottom', col: 4, row: 3, w: 1, h: 1, show: true },
    { id: 'top', type: 'top', col: 5, row: 1, w: 1, h: 3, show: true },
    { id: 'rules', type: 'rules', col: 4, row: 4, w: 2, h: 2, show: true },
    { id: 'leader', type: 'leader', col: 4, row: 6, w: 2, h: 1, show: true },
  ];
}

export const TILE_NAMES = {
  team: 'Team panel',
  teams: 'Team leaderboard',
  top: 'Top 10',
  bottom: 'Bottom 5',
  award: 'Award',
  winner: 'Winning team',
  leader: 'In the lead',
  rules: 'Rules and schedule',
};

export function defaultConfig() {
  return {
    branding: {
      title: 'Mobile Focus Day',
      subtitle: 'Sales floor leaderboard',
      logo: '', // image as a data URL, set on the Settings page
      logoText: 'GK',
      bg: '#3b1196',
      bg2: '#5a1ec4',
      panel: '#3d0f86',
      accent: '#e8175d',
      text: '#ffffff',
      clock24: true,
    },
    teams: [
      { name: 'Excalibur Scavenger', colourName: 'Green', colour: '#16a34a', captain: 'Stacey Moore', roster: [] },
      { name: 'Everyone Earns', colourName: 'Black', colour: '#111111', captain: 'Ben Carter', roster: [] },
      { name: 'EE Stars', colourName: 'White', colour: '#f1f1f4', captain: 'Sophie Grant', roster: [] },
      { name: 'Roaming Rascals', colourName: 'Blue', colour: '#2563eb', captain: 'Priya Nair', roster: [] },
    ],
    scoring: {
      mode: 'rules', // 'rules' = work points out from the metrics, 'column' = use a Points column from the file
      rules: [
        { metric: 'mobile_sales_over_10k_sov', label: 'Mobile sale over £10K SOV', points: 3, every: 1 },
        { metric: 'mobile_sales_under_10k_sov', label: 'Mobile sale under £10K SOV', points: 2, every: 1 },
        { metric: 'mobile_leads_created', label: 'Mobile lead created', points: 2, every: 1 },
        { metric: 'mobile_landscapes', label: 'Mobile landscape', points: 1, every: 1 },
        { metric: 'dials', label: 'Every 100 dials', points: 1, every: 100 },
        { metric: 'talk_time', label: 'Every hour of talk time (max 2)', points: 1, every: 60, cap: 2 },
      ],
    },
    metrics: [],
    awards: [
      { title: 'Biggest mobile SOV meeting', metric: 'biggest_mobile_sov', unit: 'money' },
      { title: 'Biggest volume mobile meeting', metric: 'biggest_mobile_volume_lines', unit: 'count', suffix: ' lines' },
      { title: 'Most meetings booked', metric: 'meetings_booked', unit: 'count' },
      { title: 'Most landscapes', metric: 'mobile_landscapes', unit: 'count' },
      { title: 'Most talk time', metric: 'talk_time', unit: 'duration' },
    ],
    rulesText: [
      '3 pts: mobile sale over £10K SOV',
      '2 pts: mobile sale under £10K SOV (timestamp checked)',
      '2 pts: mobile lead created on the day (invite accepted, appointment within 2 weeks, or hot transfer)',
      '1 pt: mobile landscape',
      'Bonus: 100 dials 1 pt, 1h talk 1 pt, 2h talk 2 pts',
    ],
    schedule: [
      '09:45 Kick-off',
      '10:00–12:30 Morning outreach',
      '12:30–13:30 Lunch (all)',
      '13:30–16:00 Afternoon outreach',
      '16:05 Winners',
      '16:15 Admin',
    ],
    revealWinner: false,
    topCount: 10,
    bottomCount: 5,
    refreshSeconds: 10,
    layout: defaultLayout(),
    // Only used when Geko runs without a server (preview mode). On the hosted version
    // the PINs are server secrets and never stored here.
    localPins: { view: '', admin: '' },
  };
}

export function emptyState() {
  return { version: 0, updatedAt: null, config: defaultConfig(), mapping: {}, data: { players: [], source: '', importedAt: null } };
}
