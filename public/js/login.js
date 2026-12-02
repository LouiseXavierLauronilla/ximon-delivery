// The login page (index.html).
// getElementById finds a part of the HTML page by its id.
const form = document.getElementById('login-form');
const errorBox = document.getElementById('error');

// Already logged in? Go straight to the app.
async function goToAppIfLoggedIn() {
  const res = await fetch('/api/me');
  if (res.ok) location.href = '/app.html';
}
goToAppIfLoggedIn();

// When Log in is pressed: send the username and password to the server.
form.addEventListener('submit', async (event) => {
  event.preventDefault();  // stops the browser from reloading the page
  errorBox.hidden = true;
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: document.getElementById('username').value,
        password: document.getElementById('password').value,
      }),
    });
    if (res.ok) {
      location.href = '/app.html';
      return;
    }
    const data = await res.json();
    errorBox.textContent = data.error || 'Could not log in.';
  } catch {
    errorBox.textContent = 'Cannot reach the server. Check the Wi-Fi and the address.';
  }
  errorBox.hidden = false;
});
