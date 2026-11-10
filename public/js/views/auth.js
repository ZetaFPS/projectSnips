import { post, tokenStore } from "../api.js";
import { $, act, field, readForm } from "../ui.js";
import { boot } from "../main.js";

export function loginView(main) {
  main.innerHTML = `<div class="auth-wrap">
    <img class="auth-logo" src="img/snips-logo.png" alt="Snips: When Less is More" width="220" height="199">
    <div class="card">
      <h1>Log in to Snips</h1>
      <p class="muted">Spay/neuter day registration with Lebanon Veterinary Hospital.</p>
      <form id="f" class="stack">
        ${field("Email or phone number", `<input name="identifier" autocomplete="username" required>`)}
        ${field("Password", `<input name="password" type="password" autocomplete="current-password" required>`)}
        <button class="btn primary big block">Log in</button>
      </form>
    </div>
    <div class="card">
      <h3>New rescue or shelter?</h3>
      <p class="muted">Create an account for your organization to register animals for an event.</p>
      <a class="btn block" href="#/signup">Create an account</a>
    </div></div>`;
  $("#f").onsubmit = (e) => {
    e.preventDefault();
    act(e.submitter, async () => {
      const r = await post("/api/auth/login", readForm(e.target));
      tokenStore.set(r.token);
      await boot("#/");
    });
  };
}

export function signupView(main) {
  main.innerHTML = `<div class="auth-wrap">
    <img class="auth-logo" src="img/snips-logo.png" alt="Snips: When Less is More" width="220" height="199">
    <div class="card">
      <h1>Create your organization's account</h1>
      <p class="muted">You'll use this to register animals and get updates on event day.</p>
      <form id="f" class="stack">
        <h3>Your organization</h3>
        ${field('Organization name <span class="req">*</span>', `<input name="name" required>`)}
        ${field("Type", `<select name="type"><option value="RESCUE">Rescue</option><option value="ANIMAL_CONTROL">Animal control</option><option value="OTHER">Other</option></select>`)}
        ${field('Main contact name <span class="req">*</span>', `<input name="contactName" autocomplete="name" required>`)}
        ${field('Main contact cell phone <span class="req">*</span>', `<input name="contactPhone" type="tel" autocomplete="tel" required placeholder="(860) 555-0123">`, "We text this number when your animals are ready for pickup.")}
        ${field('Mailing address <span class="req">*</span>', `<input name="address" autocomplete="street-address" required placeholder="Street, Town, CT ZIP">`, "No PO boxes. Printed on rabies certificates.")}
        ${field("Contact email", `<input name="contactEmail" type="email" autocomplete="email">`, "Leave blank to use your login email.")}
        <h3>Who is responsible for billing?</h3>
        <div class="grid grid-2">
          ${field("Name", `<input name="billingName">`, "If different from the main contact.")}
          ${field("Email", `<input name="billingEmail" type="email">`)}
        </div>
        <h3>Your login</h3>
        ${field('Email <span class="req">*</span>', `<input name="email" type="email" autocomplete="email" required>`)}
        ${field('Password <span class="req">*</span>', `<input name="password" type="password" autocomplete="new-password" minlength="10" required>`, "At least 10 characters.")}
        <button class="btn primary big block">Create account</button>
        <p class="muted small">Already have an account? <a href="#/login">Log in</a></p>
      </form>
    </div></div>`;
  $("#f").onsubmit = (e) => {
    e.preventDefault();
    const d = readForm(e.target);
    act(e.submitter, async () => {
      const r = await post("/api/auth/register-org", {
        organization: {
          name: d.name, type: d.type, contactName: d.contactName, contactPhone: d.contactPhone, address: d.address,
          contactEmail: d.contactEmail ?? d.email, billingName: d.billingName, billingEmail: d.billingEmail,
        },
        user: { name: d.contactName, email: d.email, password: d.password },
      });
      tokenStore.set(r.token);
      await boot("#/add");
    });
  };
}
