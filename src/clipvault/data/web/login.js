// The login page: post the password to /api/login, which sets the session cookie, then go to
// the page. Wrong passwords and the wait after too many are the server's answers, shown as is.
"use strict";

const form = document.getElementById("login-form");
const msg = document.getElementById("login-msg");
const submit = document.getElementById("login-submit");

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  submit.disabled = true;
  msg.className = "form-msg";
  msg.textContent = "Checking…";
  try {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: document.getElementById("password").value }),
    });
    if (res.ok) {
      window.location.replace("/");
      return;
    }
    const data = await res.json().catch(() => ({}));
    msg.className = "form-msg error";
    msg.textContent = data.error || `${res.status} ${res.statusText}`;
    document.getElementById("password").select();
  } catch (err) {
    msg.className = "form-msg error";
    msg.textContent = err.message;
  } finally {
    submit.disabled = false;
  }
});
