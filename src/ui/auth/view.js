export function authMarkup() {
  return `<section class="auth-screen" aria-label="Daily account"><div class="auth-card">
    <div class="auth-brand">◈ Daily</div>
    <div id="welcome"><h1>Selamat datang</h1><p class="muted">A little progress every day.</p>
      <p class="welcome-login"><button class="primary" id="goLogin">Masuk</button></p>
      <p class="welcome-register"><button id="goRegister">Daftar</button></p></div>
    <form id="loginForm" hidden><h1>Masuk</h1>
      <label>Email<input id="loginEmail" type="email" autocomplete="username" required></label>
      <label>Password<input id="loginPassword" type="password" autocomplete="current-password" required></label>
      <button class="primary">Masuk</button><button type="button" class="auth-link" id="loginRegister">Belum punya akun? Daftar</button>
      <button type="button" class="auth-link" id="loginBack">Kembali</button></form>
    <form id="registerForm" hidden><h1>Daftar</h1>
      <label>Nama<input id="regName" autocomplete="name" required></label>
      <label>Email<input id="regEmail" type="email" autocomplete="email" required></label>
      <label>Jabatan<input id="regJob" autocomplete="organization-title" required></label>
      <label>Password<input id="regPassword" type="password" autocomplete="new-password" minlength="12" required></label>
      <label>Konfirmasi password<input id="regConfirm" type="password" autocomplete="new-password" minlength="12" required></label>
      <button class="primary">Daftar</button><button type="button" class="auth-link" id="registerLogin">Sudah punya akun? Masuk</button>
      <button type="button" class="auth-link" id="registerBack">Kembali</button></form>
    <p id="authError" class="danger" role="alert"></p>
  </div></section>`;
}

export function bindAuthView(get, selectView, setState, actions) {
  for (const [id, view] of Object.entries({
    goLogin: "login",
    goRegister: "register",
    loginRegister: "register",
    registerLogin: "login",
    loginBack: "welcome",
    registerBack: "welcome",
  }))
    get(id).addEventListener("click", () => selectView(view));

  get("loginForm").addEventListener("submit", (event) => {
    event.preventDefault();
    actions.onSubmitLogin?.({
      email: get("loginEmail").value.trim(),
      password: get("loginPassword").value,
    });
  });
  get("registerForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = get("regName").value.trim();
    const jobTitle = get("regJob").value.trim();
    const password = get("regPassword").value;
    const confirm = get("regConfirm").value;
    let error = "";
    if (!name || !jobTitle) error = "Nama dan jabatan wajib diisi.";
    else if (password.length < 12) error = "Password minimal 12 karakter.";
    else if (password !== confirm) error = "Konfirmasi password tidak cocok.";
    if (error) return setState({ error });
    setState({ error: null });
    actions.onSubmitRegister?.({
      name,
      jobTitle,
      email: get("regEmail").value.trim(),
      password,
    });
  });
}
