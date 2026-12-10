--- bored-pristine/src/hub/account-ui.js
+++ bored-main/src/hub/account-ui.js
@@ -17,6 +17,8 @@
   const action = $('#account-action');
   const signout = $('#account-signout');
   const accountPanel = $('#account-panel');
+  const nameField = $('#account-name');
+  const rename = $('#account-name-change');
   const label = $('#profile-label');
   label.textContent = guest ? 'Sign in / Account' : (getHandle() || suggestedHandle());
   addMedal(label,guest?'':getHandle());
@@ -27,6 +29,8 @@
     action.hidden = true;
     signout.hidden = true;
     accountPanel.hidden = true;
+    if (nameField) nameField.textContent = 'Sign in to choose one.';
+    if (rename) rename.hidden = true;
     return;
   }
   if (!guest) {
@@ -40,6 +44,8 @@
     action.classList.remove('primary');
     signout.hidden = false;
     accountPanel.hidden = false;
+    if (nameField) nameField.textContent = getHandle() || suggestedHandle();
+    if (rename) rename.hidden = false;
   } else {
     state.textContent = 'Playing as a guest. Your scores stay in this browser until you make an account.';
     action.textContent = 'Sign in';
@@ -48,6 +54,8 @@
     action.classList.add('primary');
     signout.hidden = true;
     accountPanel.hidden = true;
+    if (nameField) nameField.textContent = 'Sign in to choose one.';
+    if (rename) rename.hidden = true;
   }
 }
 
@@ -233,9 +241,16 @@
   return name;
 }
 
-function openNameChangeDialog() {
+let nameChangeRequired = false;
+
+function openNameChangeDialog(required = false) {
   const dialog = $('#name-change-dialog');
   if (!dialog || dialog.open) return;
+  nameChangeRequired = required;
+  $('#name-change-title').textContent = required ? 'A new name, please' : 'Change your display name';
+  $('#name-change-copy').textContent = required
+    ? "Sorry, but your username isn't quite school appropriate... This is a school site, you know. Change it to something better, or a more obscure reference :)"
+    : 'This is the name on the board and next to your scores.';
   $('#name-change-input').value = '';
   $('#name-change-message').textContent = '';
   openDialog(dialog);
@@ -248,7 +263,7 @@
 async function checkNameChange() {
   if (!hasIdentity() || !backendReady()) return;
   try {
-    if (await profileNameChangeRequired()) openNameChangeDialog();
+    if (await profileNameChangeRequired()) openNameChangeDialog(true);
   } catch {}
 }
 
@@ -298,10 +313,11 @@
   $('#auth-toggle').onclick = () => openAuthDialog(authMode === 'signup' ? 'signin' : 'signup');
   $('#auth-form').addEventListener('submit', submitAuth);
   $('#auth-dialog').addEventListener('click', event => { if (event.target === $('#auth-dialog')) closeAuthDialog(); });
+  if ($('#account-name-change')) $('#account-name-change').onclick = () => openNameChangeDialog(false);
   if ($('#name-change-form')) {
     $('#name-change-form').addEventListener('submit', submitNameChange);
     // This one has no way out: the name changes first, the prompt goes after.
-    $('#name-change-dialog').addEventListener('cancel', event => event.preventDefault());
+    $('#name-change-dialog').addEventListener('cancel', event => { if (nameChangeRequired) event.preventDefault(); });
     $('#name-change-dialog').addEventListener('close', () => { if (hasIdentity()) void checkNameChange(); });
   }
 
--- bored-pristine/src/index.html
+++ bored-main/src/index.html
@@ -213,8 +213,8 @@
             <h3 id="account-panel-heading">Account</h3>
             <p></p>
           </div></div>
-          <div class="settings-row"><div><p class="invite-label">Display name</p></div>
-            </div>
+          <div class="settings-row"><div><p class="invite-label">Display name</p><p id="account-name">Sign in to choose one.</p></div>
+            <button id="account-name-change" class="action" type="button" hidden>Change name</button></div>
           <div class="settings-row"><div><p class="invite-label">Sign out</p><p>Your scores will still be saved.</p></div>
             <button id="account-signout" class="action" type="button">Sign out</button></div>
         </section>
