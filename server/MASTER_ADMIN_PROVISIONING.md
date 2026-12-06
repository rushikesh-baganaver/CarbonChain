# Explicit Master Admin provisioning

Public account registration always creates a normal `user` account. Application startup
never promotes the first account automatically. This prevents an unknown first registrant
from claiming root authority.

## Initial setup

1. Create the intended Master Admin account through the normal registration flow.
2. Stop the CarbonChain server so the SQLite database is not being changed concurrently.
3. Back up the active database file.
4. From the `server` directory, run:

   ```powershell
   node scripts/provision-master-admin.js master-admin@example.com --confirm
   ```

   If the database is stored elsewhere, pass its path before `--confirm`:

   ```powershell
   node scripts/provision-master-admin.js master-admin@example.com "C:\\path\\to\\carbonchain.db" --confirm
   ```

5. Restart the server and sign in with that account. Confirm its role is `master_admin`
   before configuring any blockchain wallet.

The command requires an existing account and refuses to run if a Master Admin already
exists. It does not replace a lost root account, change the immutable on-chain root, or
enable blockchain mode. Root recovery is a separate, reviewed procedure.

## Tests

Run the backend suite from the repository root:

```powershell
npm test --prefix server
```
