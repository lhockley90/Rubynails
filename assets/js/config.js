// Rubie Nails site settings. Change details here and every page picks them up.
window.RUBIE = {
  // While true: shows the preview bar and keeps the site off Google. Set to false at launch
  // (and remove the X-Robots-Tag header in vercel.json + the Disallow line in robots.txt).
  preview: true,

  supabaseUrl: "https://areugkrecpsgygndplfk.supabase.co",
  supabaseKey: "sb_publishable_FUYkz8NwJzMi-GhKAGAhOw_YgXC3xy2", // publishable key, safe in the browser

  salon: {
    name: "Rubie Nails",
    phone: "07455 353194",
    phoneIntl: "447455353194",
    email: "rubienailshdltd181120@gmail.com",
    address: "125 High Street, Porthmadog, LL49 9HA",
    instagram: "https://www.instagram.com/rubie.nails_porthmadog/",
    facebook: "https://www.facebook.com/search/top?q=Rubie%20Nails%20Porthmadog",
    maps: "https://www.google.com/maps/search/?api=1&query=Rubie+Nails+125+High+Street+Porthmadog+LL49+9HA",
  },

  // 0 = Sunday. Times are 24h "HH:MM", UK time. null = closed.
  hours: {
    0: null,
    1: ["09:00", "18:00"],
    2: ["09:00", "18:00"],
    3: ["09:00", "18:00"],
    4: ["09:00", "18:00"],
    5: ["09:00", "18:00"],
    6: ["09:00", "17:30"],
  },

  depositPolicy:
    "Your deposit comes off your bill. Need to move or cancel? Let us know at least 24 hours before and we'll carry it over or refund it. If we can't fit you in, you get it back in full.",
};
