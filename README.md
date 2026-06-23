# NegoBot Escrow - Automated Dispute Resolution & Proportional Settlement

NegoBot Escrow is a decentralized dispute resolution and escrow settlement platform that replaces rigid binary win/lose outcomes with proportional splits calculated by AI Validators.

## The Pitch: Why NegoBot Escrow DIES without GenLayer

1. **No Flexible Consensus**: Standard blockchains enforce absolute identity consensus (`strict_eq`). If two validator nodes run AI mediation and output slightly different split ratios (e.g. 70-30 vs 71-29), standard contracts fail to reach consensus and abort. NegoBot Escrow utilizes GenLayer's custom validator protocols to coordinate "Consensus on a Spectrum", accepting splits that differ by less than 10%.
2. **No Web-Scraping**: Escrow contracts cannot fetch and read off-chain dispute evidence (emails, Slack logs, Notion pages) directly. GenLayer AI Validators render pages natively using `gl.nondet.web.render`.
3. **No Impartial AI Mediation**: Standard smart contracts cannot perform qualitative assessments of communication logs. GenLayer enables executing LLM mediation prompts directly at the consensus layer, distributing funds autonomously according to fault.

---

## Core Architecture

```mermaid
sequenceDiagram
    actor Client
    actor Freelancer
    participant Contract as Intelligent Contract
    participant Validators as GenLayer AI Validators

    Client->>Contract: create_escrow(freelancer_address) + locks funds
    Client->>Contract: submit_evidence(escrow_id, client_evidence_url)
    Freelancer->>Contract: submit_evidence(escrow_id, freelancer_evidence_url)
    Client->>Contract: resolve_dispute(escrow_id)
    activate Contract
    Contract->>Validators: Run nondet tasks (leader_fn & validator_fn)
    activate Validators
    Validators->>Validators: Scrape Client evidence URL (web.render)
    Validators->>Validators: Scrape Freelancer evidence URL (web.render)
    Validators->>Validators: Run LLM mediation & suggest split (exec_prompt)
    Validators-->>Contract: Validator checks if |Leader Split - Val Split| <= 10%
    deactivate Validators
    Contract->>Client: Transfer client_split % of locked funds
    Contract->>Freelancer: Transfer freelancer_split % of locked funds
    Contract->>Contract: Set escrow resolved = True
    deactivate Contract
```

---

## How to Deploy to GenLayer Studio

1. Open [GenLayer Studio](https://studio.genlayer.com/).
2. Create a new contract file named `negobotescrow.py`.
3. Copy and paste the contract code from [negobotescrow.py](contracts/negobotescrow.py) into the editor.
4. Select the appropriate compiler/runner version that matches the Depends comment.
5. Click **Compile** and then click **Deploy**.
6. Copy the deployed contract address.

---

## Local Setup & Development

### Installation

1. Navigate to the frontend folder:
   ```bash
   cd frontend
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Update the deployed contract address in `frontend/.env`:
   ```env
   VITE_CONTRACT_ADDRESS=0x... (Your deployed address)
   VITE_RPC_URL=https://studio.genlayer.com/api
   ```

### Execution

To run the local development server:
```bash
npm run dev
```

To build the static production bundle:
```bash
npm run build
```
