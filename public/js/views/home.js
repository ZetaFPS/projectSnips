// Public homepage shown to signed-out visitors at "#/".

const icon = {
  clipboard: `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="10" y="8" width="28" height="34" rx="4" fill="#e9eef9" stroke="currentColor" stroke-width="2.5"/><rect x="17" y="4" width="14" height="8" rx="2" fill="#fff" stroke="currentColor" stroke-width="2.5"/><path d="M17 22h14M17 29h14M17 36h8" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>`,
  hospital: `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 42V18l16-10 16 10v24z" fill="#e9eef9" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/><path d="M24 21v12M18 27h12" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M4 42h40" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>`,
  phone: `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="13" y="4" width="22" height="40" rx="4" fill="#e9eef9" stroke="currentColor" stroke-width="2.5"/><path d="M21 38h6" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><rect x="17" y="12" width="14" height="10" rx="3" fill="#fff" stroke="currentColor" stroke-width="2"/><path d="m20.5 17 2.5 2.5 4.5-4.5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  bill: `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M12 4h24v40l-4-3-4 3-4-3-4 3-4-3-4 3z" fill="#e9eef9" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/><path d="M18 14h12M18 21h12M18 28h7" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>`,
  certificate: `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="5" y="8" width="38" height="28" rx="3" fill="#e9eef9" stroke="currentColor" stroke-width="2.5"/><path d="M12 17h16M12 24h10" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><circle cx="34" cy="27" r="6" fill="#fff" stroke="currentColor" stroke-width="2.5"/><path d="m31 32-2 10 5-3 5 3-2-10" fill="#fff" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/></svg>`,
  live: `<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="18" fill="#e9eef9" stroke="currentColor" stroke-width="2.5"/><path d="M24 13v11l7 5" stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const steps = [
  ["clipboard", "Register your animals", "Add each animal before the event: name, sex, age and weight, plus the vaccines and extra services you want."],
  ["hospital", "Drop off on event day", "Our team checks every animal in and tracks it through surgery and recovery, so nothing gets lost in a busy day."],
  ["phone", "Get a text at pickup", "We text your contact the moment your animals are ready to go home. No calling the front desk to ask."],
];

const features = [
  ["bill", "One group bill", "Every animal your organization brings is on one balance per event. Review it and pay online by card."],
  ["certificate", "Records ready to go", "Rabies certificates and medical records are generated for each animal and ready when you pick up."],
  ["live", "Live status", "See where each of your animals is during the day, from checked in to ready for pickup."],
];

export function homeView(main) {
  main.innerHTML = `
  <section class="home-hero">
    <div class="home-wrap home-hero-grid">
      <div class="home-hero-copy">
        <p class="home-eyebrow">Lebanon Veterinary Hospital · Lebanon, CT</p>
        <h1>Spay/neuter days, organized from sign-up to pickup.</h1>
        <p class="home-lede">Snips is how rescues, shelters and animal control register animals for our
          high-volume spay/neuter events, and how our team keeps every one of them on track until they head home.</p>
        <div class="home-cta">
          <a class="btn primary big" href="#/signup">Register your rescue</a>
          <a class="btn big" href="#/login">Log in</a>
        </div>
      </div>
      <div class="home-hero-art">
        <div class="home-logo-disc"><img src="img/snips-logo.png" alt="Snips: When Less is More" width="440" height="398"></div>
        <div class="home-float home-float-a">${icon.phone}<span><strong>Milo is ready</strong><small>Pickup text sent</small></span></div>
        <div class="home-float home-float-b">${icon.certificate}<span><strong>Rabies certificate</strong><small>Ready at pickup</small></span></div>
      </div>
    </div>
  </section>

  <section class="home-section">
    <div class="home-wrap">
      <h2 class="home-h2">How it works</h2>
      <ol class="home-steps">
        ${steps.map(([ic, title, body], i) => `<li class="home-step">
          <div class="home-step-icon">${icon[ic]}<span class="home-step-num">${i + 1}</span></div>
          <h3>${title}</h3><p>${body}</p></li>`).join("")}
      </ol>
    </div>
  </section>

  <section class="home-band">
    <div class="home-wrap home-band-grid">
      <div>
        <h2 class="home-h2">When less is more</h2>
        <p>Every spay and neuter means fewer unplanned litters and fewer animals waiting for homes.
          Snips handles the paperwork so rescues and our clinic can spend event day on the animals.</p>
      </div>
      <ul class="home-features">
        ${features.map(([ic, title, body]) => `<li><div class="home-feature-icon">${icon[ic]}</div>
          <div><h3>${title}</h3><p>${body}</p></div></li>`).join("")}
      </ul>
    </div>
  </section>

  <section class="home-section home-final">
    <div class="home-wrap">
      <h2 class="home-h2">Bringing animals to the next event?</h2>
      <p class="muted">Create an account for your organization. It takes a few minutes, and you can add animals right away.</p>
      <div class="home-cta center">
        <a class="btn primary big" href="#/signup">Create an account</a>
        <a class="btn big" href="#/login">I already have one</a>
      </div>
    </div>
  </section>`;
}
