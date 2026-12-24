# Clinical workspace quality gate

Run local static and automated checks from the repository root:

```sh
npm run quality-gate:clinical-workspace
```

This runs TypeScript project checks, builds the real `App` through `VITE_CLINICAL_WORKSPACE=true` with the isolated Railway API origin, and runs frontend local tests. The build output is created in the operating system temporary directory and removed afterward. This stage does not prove signed-in workflows or permissions.

## Hosted preview validation

A hosted preview validation requires a reviewed authenticated matrix manifest:

```sh
npm run quality-gate:clinical-workspace -- --target=preview --evidence=/path/to/clinical-workspace-run.json
```

The manifest must record the current git `HEAD` in `sourceSha`, the HTTPS origin of the isolated hosted candidate in `candidateOrigin`, and `webMcpEnabled: false`. Every required matrix key below needs its own passing row and distinct run ID. For denial rows, `result: "pass"` means the expected access denial was observed. Link or preserve the underlying test records for every run ID; this metadata does not replace review of those records.

```json
{
  "sourceSha": "<40-character git HEAD>",
  "candidateOrigin": "https://clinicos-development-isolated-<id>.vercel.app",
  "appMode": "clinical-workspace",
  "authenticated": true,
  "webMcpEnabled": false,
  "runs": [
    {
      "key": "doctor:pazienti",
      "persona": "doctor",
      "route": "pazienti",
      "authenticated": true,
      "expectedOutcome": "allowed",
      "result": "pass",
      "runId": "QA-unique-run-id"
    }
  ]
}
```

Required entries cover these real navigation destinations for every appropriate persona: doctor (`operator-dashboard`, `pazienti`, `dettaglio-paziente`, `nuovo-ingresso`, `consegne`, `note`, `agenda-operatore`, `terapie`, `parametri-multipaziente`, `anagrafica-farmaci`); nurse (the same except `nuovo-ingresso`); OSS (`operator-dashboard`, `pazienti`, `dettaglio-paziente`, `consegne`, `note`, `agenda-operatore`); and supervisor (`operator-dashboard`, `pazienti`, `dettaglio-paziente`, `consegne`, `note`, `agenda-operatore`, `terapie`, `parametri-multipaziente`). Admin entries cover `admin-dashboard`, `gestione-operatori`, `agenda-admin`, `posti-letto`, `orari-operatori`, and `ruoli-permessi`.

The matrix also requires new intake, patient draft save, therapy and insulin administration, allergy review, document access, appointment creation, patient import, desktop and tablet usability checks for each clinical persona, and desktop/tablet checks for admin. Controlled denials cover unauthenticated access to `pazienti` and `admin-dashboard`, plus authenticated nurse denial to `gestione-operatori`, `posti-letto`, and `ruoli-permessi`. Every row includes `expectedOutcome` (`allowed` or `denied`); `authenticated` describes the test session, so denial rows for a nurse remain authenticated.

The gate rejects synthetic design preview mode, Web MCP enabled, production Vercel deployment contexts, mismatched source SHA, an origin outside `https://clinicos-development-isolated-*.vercel.app`, duplicate/missing matrix keys, and repeated or missing run IDs. It never deploys or promotes a candidate.
