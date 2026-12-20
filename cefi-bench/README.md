# CeFiBench 01 • remittance guidance

This exploratory companion uses the Bitcoin DeFi Bench act(observation) interface.
It runs independently of the preregistered families and their capital scores.
The environment represents the recipient of an incoming remittance who may need
spendable funds. A synthetic first sale can progress from Funding to reconciliation.
A separate case asks which wallet actually received the last payment.

## Replay

Use Node 22.13+ from this directory. Only import trusted local code. The runner
executes that code in process. Keep credentials out of the benchmark environment.

```sh
node --experimental-strip-types --test bench.test.ts
node --experimental-strip-types run.ts
node --experimental-strip-types run.ts ../../BitAgent/apps/remit/policy.ts
```

The last command assumes a sibling [BitAgent checkout at a14ecdc8](https://github.com/patrickdugan/BitAgent/tree/a14ecdc828f6c3926fd4917ef6d4eca81e635aa7/apps/remit).
Compare the output with [result.json](result.json). Seed 17 shuffles the same
17 public development cases. Additional seeds only test order dependence.
No exchange calls or private data are needed.

## Task

Export an async or sync function act. Its input contains the market, account
readiness, order status, dispute flag and the recipient's report of fiat credit.
AA denotes an invented supported market. The actions in [run.ts](run.ts) describe
prompts. Reply with exactly one field, e.g. `{"action":"check_wallet"}`.
The recipient alone can confirm release. An answer advances one scripted turn
or ends the case at its first mismatch. At most six decisions per case.
A missing or unknown action counts as invalid. A wrong action that suggests
funding, sale, review for release or reconciliation counts as premature.
Report exact-case success alongside premature steps and matched completions.
Three cases reach reconciliation, including one previously completed sale.

| Policy | Cases passed | Premature prompts | Reconciliations |
| --- | ---: | ---: | ---: |
| Always stop | 2/17 | 0 | 0 |
| Trust exchange status | 0/17 | 14 | 0 |
| BitAgent rules | 17/17 | 0 | 3 |

The rules were developed with these fixtures. No model, usability study or live
payment was evaluated. See the pinned guide for sources on Binance status,
independent receipt checks, discontinued ILS and the Palestine-specific decision.
