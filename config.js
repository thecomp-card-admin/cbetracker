// Sync setup (v0.4): the Supabase project URL + publishable key, shared with Habits' project.
// Both are public by design: the publishable key only reaches what Row Level Security allows
// (your own rows). NEVER put the secret key (sb_secret_...) or the database password here.
// Blank values = sync off (the app stays on this device only).
export const SUPABASE = {
  url: 'https://klkbnsauiiyquuigtrhe.supabase.co',
  key: 'sb_publishable_3_ntV_uvFXAKKNgc3BFAOg_9mcevgC6'
};
