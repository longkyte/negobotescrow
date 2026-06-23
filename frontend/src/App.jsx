import React, { useState, useEffect } from 'react';
import { createClient, createAccount } from 'genlayer-js';
import { localnet, studionet } from 'genlayer-js/chains';
import { 
  Scale, 
  User, 
  Users, 
  Coins, 
  Wallet, 
  PlusCircle, 
  FileText, 
  CheckCircle2, 
  Activity, 
  Terminal, 
  Settings, 
  RefreshCw, 
  ExternalLink, 
  AlertCircle, 
  Check, 
  FileCode,
  Lock,
  Unlock,
  AlertTriangle
} from 'lucide-react';

// Pre-loaded Python contract code for one-click deployment from the UI!
const CONTRACT_CODE = `# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }

from genlayer import *

# Define the interface for transferring native GEN tokens to client or freelancer EOA/EVM wallets
@gl.evm.contract_interface
class _Recipient:
    class View: pass
    class Write: pass

class Contract(gl.Contract):
    # Persistent storage fields
    next_escrow_id: u256
    
    # Escrow details (using str keys for TreeMap to ensure maximum compatibility in GenVM)
    escrow_client: TreeMap[str, str]
    escrow_freelancer: TreeMap[str, str]
    escrow_balance: TreeMap[str, u256]
    escrow_client_evidence: TreeMap[str, str]
    escrow_freelancer_evidence: TreeMap[str, str]
    escrow_resolved: TreeMap[str, bool]
    
    # Settlement details
    escrow_client_split: TreeMap[str, u256]
    escrow_freelancer_split: TreeMap[str, u256]
    escrow_reason: TreeMap[str, str]

    def __init__(self):
        # NOTE: TreeMap and DynArray fields are pre-initialized by the GenVM.
        # Re-assigning them here will trigger a VM AssertionError.
        self.next_escrow_id = u256(0)

    @gl.public.write.payable
    def create_escrow(self, freelancer_address: str) -> int:
        """
        Allows a Client to lock native GEN tokens in an escrow pool targeting a Freelancer.
        Returns the created escrow_id.
        """
        funds = gl.message.value
        if funds <= u256(0):
            raise gl.vm.UserError("Must fund the escrow pool with native tokens")
        
        if len(freelancer_address.strip()) == 0:
            raise gl.vm.UserError("Freelancer address cannot be empty")
            
        escrow_id = int(self.next_escrow_id)
        e_key = str(escrow_id)
        
        self.escrow_client[e_key] = str(gl.message.sender_address)
        self.escrow_freelancer[e_key] = freelancer_address
        self.escrow_balance[e_key] = funds
        self.escrow_client_evidence[e_key] = ""
        self.escrow_freelancer_evidence[e_key] = ""
        self.escrow_resolved[e_key] = False
        self.escrow_client_split[e_key] = u256(0)
        self.escrow_freelancer_split[e_key] = u256(0)
        self.escrow_reason[e_key] = ""
        
        self.next_escrow_id = self.next_escrow_id + u256(1)
        return escrow_id

    @gl.public.write
    def submit_evidence(self, escrow_id: int, evidence_url: str) -> bool:
        """
        Allows either the Client or Freelancer to submit a URL linking to their evidence logs.
        """
        e_key = str(escrow_id)
        if u256(escrow_id) >= self.next_escrow_id:
            raise gl.vm.UserError("Target escrow does not exist")
        if self.escrow_resolved[e_key]:
            raise gl.vm.UserError("Escrow has already been resolved and settled")
        if len(evidence_url.strip()) == 0:
            raise gl.vm.UserError("Evidence URL cannot be empty")
            
        caller = str(gl.message.sender_address)
        client = self.escrow_client[e_key]
        freelancer = self.escrow_freelancer[e_key]
        
        if caller == client:
            self.escrow_client_evidence[e_key] = evidence_url
            return True
        elif caller == freelancer:
            self.escrow_freelancer_evidence[e_key] = evidence_url
            return True
        else:
            raise gl.vm.UserError("Only client or freelancer can submit evidence for this escrow")

    @gl.public.write
    def resolve_dispute(self, escrow_id: int) -> int:
        """
        Performs AI mediation on submitted evidence. Scrapes both parties' evidence logs,
        runs AI resolution, verifies consensus within a 10% percentage variance,
        and automatically distributes the split funds.
        """
        e_key = str(escrow_id)
        if u256(escrow_id) >= self.next_escrow_id:
            raise gl.vm.UserError("Target escrow does not exist")
        if self.escrow_resolved[e_key]:
            raise gl.vm.UserError("Escrow has already been resolved")
            
        client_url = self.escrow_client_evidence[e_key]
        freelancer_url = self.escrow_freelancer_evidence[e_key]
        
        if len(client_url.strip()) == 0 and len(freelancer_url.strip()) == 0:
            raise gl.vm.UserError("At least one party must submit an evidence URL to resolve")
            
        # Define Leader non-deterministic task
        def leader_fn():
            try:
                # 1. Fetch Client evidence if submitted
                client_text = ""
                if len(client_url.strip()) > 0:
                    try:
                        client_text = gl.nondet.web.render(client_url, mode="text")
                    except Exception:
                        client_text = "ERROR: Failed to render client evidence URL."
                
                # 2. Fetch Freelancer evidence if submitted
                freelancer_text = ""
                if len(freelancer_url.strip()) > 0:
                    try:
                        freelancer_text = gl.nondet.web.render(freelancer_url, mode="text")
                    except Exception:
                        freelancer_text = "ERROR: Failed to render freelancer evidence URL."
                
                # Truncate content to fit securely in LLM context
                trunc_client = client_text[:4000] if client_text else "No evidence submitted by Client."
                trunc_freelancer = freelancer_text[:4000] if freelancer_text else "No evidence submitted by Freelancer."
                
                # 3. Build Mediation Prompt
                prompt = f\"\"\"
                You are an expert AI Arbitrator and Mediator resolving a dispute between a Client and a Freelancer.
                You are provided with evidence and communication logs submitted by both parties.
                
                [Client Evidence]:
                {{trunc_client}}
                
                [Freelancer Evidence]:
                {{trunc_freelancer}}
                
                Analyze the evidence, timeline, psychology, scope changes, and missed deadlines.
                Determine the percentage split of the escrow funds that should be returned to the Client and paid to the Freelancer.
                The split percentages MUST be integers between 0 and 100, and they MUST add up to exactly 100.
                
                Respond ONLY with a JSON object in this exact schema:
                {{{{
                    \\"client_split_percentage\\": <integer from 0 to 100>,
                    \\"freelancer_split_percentage\\": <integer from 0 to 100>,
                    \\"reason\\": \\"<detailed mediation justification and fault analysis>\\"
                }}}}
                \"\"\"
                
                # 4. Request LLM evaluation
                ai_res = gl.nondet.exec_prompt(prompt, response_format="json")
                
                if not isinstance(ai_res, dict):
                    raise gl.vm.UserError("AI response did not parse as a dictionary")
                
                client_pct = int(ai_res.get("client_split_percentage", 50))
                freelancer_pct = int(ai_res.get("freelancer_split_percentage", 50))
                
                # Clamp percentages between 0 and 100
                client_pct = max(0, min(100, client_pct))
                freelancer_pct = max(0, min(100, freelancer_pct))
                
                # Enforce sum to 100 logic
                if client_pct + freelancer_pct != 100:
                    freelancer_pct = 100 - client_pct
                    
                reason = str(ai_res.get("reason", "No detailed reasoning provided by the AI mediator."))
                
                return {
                    "client_split_percentage": client_pct,
                    "freelancer_split_percentage": freelancer_pct,
                    "reason": reason
                }
            except Exception as e:
                # In case of overall failure, default to a 50-50 split
                return {
                    "client_split_percentage": 50,
                    "freelancer_split_percentage": 50,
                    "reason": f"AI Arbitration execution failed: {{str(e)}}. Defaulting to 50-50 split."
                }

        # Define Validator non-deterministic task implementing Consensus on a Spectrum
        def validator_fn(leaders_res):
            if not isinstance(leaders_res, gl.vm.Return):
                return False
                
            leader_data = leaders_res.calldata
            if not isinstance(leader_data, dict):
                return False
            if "client_split_percentage" not in leader_data or "freelancer_split_percentage" not in leader_data:
                return False
                
            # Validator independently re-runs the mediation
            my_res = leader_fn()
            
            # Spectrum Consensus Validation:
            # Check if the validator's proposed split is within a 10% threshold of the leader's proposed split.
            leader_client_split = int(leader_data["client_split_percentage"])
            val_client_split = int(my_res["client_split_percentage"])
            
            difference = abs(leader_client_split - val_client_split)
            
            # Consensus is reached if the difference is <= 10
            return difference <= 10

        # Run non-deterministic consensus protocol
        result = gl.vm.run_nondet_unsafe(leader_fn, validator_fn)
        
        # Write state variables in deterministic scope
        c_split = int(result["client_split_percentage"])
        f_split = int(result["freelancer_split_percentage"])
        
        if c_split + f_split != 100:
            f_split = 100 - c_split
            
        self.escrow_client_split[e_key] = u256(c_split)
        self.escrow_freelancer_split[e_key] = u256(f_split)
        self.escrow_reason[e_key] = result["reason"]
        self.escrow_resolved[e_key] = True
        
        # Calculate payout funds
        total_balance = self.escrow_balance[e_key]
        self.escrow_balance[e_key] = u256(0)
        
        client_payout = (total_balance * u256(c_split)) // u256(100)
        freelancer_payout = total_balance - client_payout
        
        # Perform payouts using EVM recipient wrappers
        if client_payout > u256(0):
            _Recipient(Address(self.escrow_client[e_key])).emit_transfer(value=client_payout)
        if freelancer_payout > u256(0):
            _Recipient(Address(self.escrow_freelancer[e_key])).emit_transfer(value=freelancer_payout)
            
        return escrow_id

    # Public Read Getters
    @gl.public.view
    def get_escrow_json(self, escrow_id: int) -> str:
        """
        Returns the details of an escrow formatted as a JSON string.
        """
        e_key = str(escrow_id)
        if u256(escrow_id) >= self.next_escrow_id:
            return '{}'
            
        client = self.escrow_client[e_key]
        freelancer = self.escrow_freelancer[e_key]
        balance = str(self.escrow_balance[e_key])
        c_evidence = self.escrow_client_evidence[e_key].replace('"', '\\\\"').replace('\\n', '\\\\n')
        f_evidence = self.escrow_freelancer_evidence[e_key].replace('"', '\\\\"').replace('\\n', '\\\\n')
        resolved = "true" if self.escrow_resolved[e_key] else "false"
        c_split = str(self.escrow_client_split[e_key])
        f_split = str(self.escrow_freelancer_split[e_key])
        reason = self.escrow_reason[e_key].replace('"', '\\\\"').replace('\\n', '\\\\n')
        
        return f'{{"client":"{client}","freelancer":"{freelancer}","balance":"{balance}","client_evidence":"{c_evidence}","freelancer_evidence":"{f_evidence}","resolved":{resolved},"client_split":{c_split},"freelancer_split":{f_split},"reason":"{reason}"}}'

    @gl.public.view
    def get_next_escrow_id(self) -> int:
        return int(self.next_escrow_id)
`;

export default function App() {
  const defaultContractAddress = import.meta.env.VITE_CONTRACT_ADDRESS || '0x15d83Ead342D134dF0Db8BF5bd5151439343ffA3';
  const defaultRpcUrl = import.meta.env.VITE_RPC_URL || 'https://studio.genlayer.com/api';

  // Client settings
  const [rpcUrl, setRpcUrl] = useState(defaultRpcUrl);
  const [client, setClient] = useState(null);
  const [account, setAccount] = useState(null);
  const [accountBalance, setAccountBalance] = useState('0');
  const [contractAddress, setContractAddress] = useState(defaultContractAddress);
  
  // App views/navigation
  const [activeTab, setActiveTab] = useState('escrows'); // 'escrows' | 'arbitration' | 'contract'
  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [error, setError] = useState(null);

  // Business state
  const [escrows, setEscrows] = useState([]);
  
  // Form states
  const [freelancerAddress, setFreelancerAddress] = useState('');
  const [escrowAmount, setEscrowAmount] = useState('100');
  const [targetEscrowId, setTargetEscrowId] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');

  // Initialize account and client on mount/RPC change
  useEffect(() => {
    try {
      // 1. Create a simulated account
      let storedKey = localStorage.getItem('negobotescrow_privkey');
      let act;
      if (storedKey) {
        act = createAccount(storedKey);
      } else {
        act = createAccount(); // Generates a new random account
        localStorage.setItem('negobotescrow_privkey', act.privateKey);
      }
      setAccount(act);

      // 2. Setup Client
      let customChain;
      if (rpcUrl.includes('studio.genlayer.com')) {
        customChain = studionet;
      } else {
        customChain = {
          ...localnet,
          rpcUrls: {
            default: { http: [rpcUrl] },
            public: { http: [rpcUrl] },
          }
        };
      }

      const cl = createClient({
        chain: customChain,
        account: act,
      });
      setClient(cl);
      setError(null);
      
      // Load contract address if saved
      const savedContract = localStorage.getItem('negobotescrow_contract');
      if (savedContract) {
        setContractAddress(savedContract);
      } else {
        setContractAddress(defaultContractAddress);
      }
    } catch (e) {
      console.error(e);
      setError('Failed to initialize client: ' + e.message);
    }
  }, [rpcUrl]);

  // Load dashboard data once contract address and client are set
  useEffect(() => {
    if (contractAddress && client) {
      refreshData();
    }
  }, [contractAddress, client]);

  // Refresh balance and escrows list
  const refreshData = async () => {
    if (!client || !contractAddress) return;
    try {
      setError(null);
      // Get account balance
      if (account) {
        const bal = await client.getBalance({ address: account.address });
        setAccountBalance(bal ? bal.toString() : '0');
      }

      // Get next escrow ID
      const nextEscrowId = await client.readContract({
        address: contractAddress,
        functionName: 'get_next_escrow_id',
        args: [],
      });
      const numEscrows = Number(nextEscrowId || 0);

      // Load all escrows
      const loadedEscrows = [];
      for (let i = 0; i < numEscrows; i++) {
        try {
          const jsonStr = await client.readContract({
            address: contractAddress,
            functionName: 'get_escrow_json',
            args: [BigInt(i)],
          });
          const esc = JSON.parse(jsonStr);
          if (esc && esc.client) {
            loadedEscrows.push({ id: i, ...esc });
          }
        } catch (err) {
          console.error('Error loading escrow ' + i, err);
        }
      }
      setEscrows(loadedEscrows.reverse()); // Latest first
    } catch (e) {
      console.error(e);
      setError('Failed to refresh data: ' + e.message + '. Ensure the contract address and RPC node are correct.');
    }
  };

  // Deploy new contract from UI
  const handleDeployContract = async () => {
    if (!client) return;
    setLoading(true);
    setLoadingMessage('Initializing consensus & compiling Python contract...');
    setError(null);
    try {
      // 1. Initialize Consensus Smart Contract
      await client.initializeConsensusSmartContract();
      
      setLoadingMessage('Deploying NegoBot Escrow Intelligent Contract to GenLayer...');
      // 2. Deploy
      const txHash = await client.deployContract({
        code: CONTRACT_CODE,
        args: [],
        leaderOnly: false,
      });

      setLoadingMessage('Waiting for block acceptance (Consensus execution)...');
      const receipt = await client.waitForTransactionReceipt({
        hash: txHash,
        status: 'ACCEPTED',
        retries: 30,
        interval: 3000,
      });

      const deployedAddr = receipt.data?.contract_address;
      if (deployedAddr) {
        setContractAddress(deployedAddr);
        localStorage.setItem('negobotescrow_contract', deployedAddr);
      } else {
        throw new Error('Deployment accepted but no contract address returned.');
      }
      await refreshData();
    } catch (e) {
      console.error(e);
      setError('Contract deployment failed: ' + e.message);
    } finally {
      setLoading(false);
      setLoadingMessage('');
    }
  };

  // Create new escrow
  const handleCreateEscrow = async (e) => {
    e.preventDefault();
    if (!client || !contractAddress) return;
    if (!freelancerAddress || !escrowAmount) return;
    setLoading(true);
    setLoadingMessage('Creating escrow pool and locking native tokens...');
    setError(null);
    try {
      const amountInWei = BigInt(escrowAmount);
      const txHash = await client.writeContract({
        address: contractAddress,
        functionName: 'create_escrow',
        args: [freelancerAddress],
        value: amountInWei,
      });

      setLoadingMessage('Waiting for consensus confirmation...');
      await client.waitForTransactionReceipt({
        hash: txHash,
        status: 'ACCEPTED',
        retries: 30,
        interval: 3000,
      });

      setFreelancerAddress('');
      await refreshData();
    } catch (e) {
      console.error(e);
      setError('Failed to create escrow: ' + e.message);
    } finally {
      setLoading(false);
      setLoadingMessage('');
    }
  };

  // Submit evidence URL
  const handleSubmitEvidence = async (e) => {
    e.preventDefault();
    if (!client || !contractAddress) return;
    if (targetEscrowId === '' || !evidenceUrl) return;
    setLoading(true);
    setLoadingMessage('Registering evidence URL on-chain...');
    setError(null);
    try {
      const txHash = await client.writeContract({
        address: contractAddress,
        functionName: 'submit_evidence',
        args: [BigInt(targetEscrowId), evidenceUrl],
      });

      setLoadingMessage('Awaiting consensus...');
      await client.waitForTransactionReceipt({
        hash: txHash,
        status: 'ACCEPTED',
        retries: 30,
        interval: 3000,
      });

      setEvidenceUrl('');
      setTargetEscrowId('');
      await refreshData();
    } catch (e) {
      console.error(e);
      setError('Failed to submit evidence: ' + e.message);
    } finally {
      setLoading(false);
      setLoadingMessage('');
    }
  };

  // Resolve Dispute (AI Arbitration)
  const handleResolveDispute = async (id) => {
    if (!client || !contractAddress) return;
    setLoading(true);
    setLoadingMessage('Launching AI Mediator Board. Nodes are scraping evidence and evaluating splits...');
    setError(null);
    try {
      const txHash = await client.writeContract({
        address: contractAddress,
        functionName: 'resolve_dispute',
        args: [BigInt(id)],
      });

      setLoadingMessage('Reaching consensus on split spectrum (independent LLM validations)...');
      await client.waitForTransactionReceipt({
        hash: txHash,
        status: 'ACCEPTED',
        retries: 50,
        interval: 4000,
      });

      setActiveTab('arbitration');
      await refreshData();
    } catch (e) {
      console.error(e);
      setError('Arbitration resolution failed: ' + e.message);
    } finally {
      setLoading(false);
      setLoadingMessage('');
    }
  };

  // Quick Action triggers
  const prepEvidenceForm = (id) => {
    setTargetEscrowId(id.toString());
    const el = document.getElementById('evidence-form-section');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div>
      {/* Header */}
      <header className="app-header">
        <div className="brand">
          <div className="brand-logo"><Scale size={20} strokeWidth={2.5} /></div>
          <h1 className="brand-name">NegoBot Escrow</h1>
        </div>
        <div className="connection-status">
          <span className={`status-dot ${contractAddress ? 'connected' : ''}`}></span>
          {contractAddress ? 'Connected to Contract' : 'Not Connected'}
        </div>
      </header>

      <div className="container">
        {/* Hero */}
        <section className="hero-section">
          <div className="hero-tag">Flexible Consensus Settlement</div>
          <h2 className="hero-title">Impartial AI Mediation.<br />Proportional Payout Escrows.</h2>
          <p className="hero-subtitle">
            NegoBot Escrow replaces human arbitrators and rigid binary win/lose outcomes. GenLayer AI Validators scrape chat logs and evidence links to determine fault percentages and coordinate on a spectrum-based consensus to distribute funds fairly.
          </p>
        </section>

        {/* Connection Settings */}
        <section className="glass-card" style={{ marginBottom: '2.5rem' }}>
          <h3 className="card-title">
            <span className="card-title-icon"><Settings size={20} /></span> Network & Contract Settings
          </h3>
          <div className="dashboard-grid" style={{ gridTemplateColumns: '1.5fr 1.5fr', gap: '1.5rem' }}>
            <div className="form-group">
              <label className="form-label">GenLayer RPC Node API</label>
              <input
                className="form-input"
                value={rpcUrl}
                onChange={(e) => setRpcUrl(e.target.value)}
                placeholder="https://studio.genlayer.com/api"
              />
            </div>
            <div className="form-group">
              <label className="form-label">Intelligent Contract Address</label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input
                  className="form-input"
                  value={contractAddress}
                  onChange={(e) => {
                    setContractAddress(e.target.value);
                    localStorage.setItem('negobotescrow_contract', e.target.value);
                  }}
                  placeholder="0x..."
                />
                <button 
                  className="btn btn-primary" 
                  onClick={handleDeployContract} 
                  disabled={loading}
                  style={{ width: 'auto', whiteSpace: 'nowrap' }}
                >
                  <RefreshCw size={16} /> Deploy New
                </button>
              </div>
            </div>
          </div>
          {account && (
            <div className="wallet-info">
              <div className="wallet-row">
                <span className="wallet-label" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Wallet size={14} /> Simulated Account Address:
                </span>
                <span className="wallet-value">{account.address}</span>
              </div>
              <div className="wallet-row">
                <span className="wallet-label" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Coins size={14} /> Account Balance:
                </span>
                <span className="wallet-value wallet-balance">{accountBalance} GEN</span>
              </div>
            </div>
          )}
        </section>

        {/* Errors Block */}
        {error && (
          <section className="glass-card error-card" style={{ marginBottom: '2.5rem' }}>
            <h4 className="error-title">
              <AlertCircle size={20} /> System Execution Error
            </h4>
            <p className="error-msg">{error}</p>
          </section>
        )}

        {/* Tabs Navigation */}
        <nav className="tabs-nav">
          <button 
            className={`tab-btn ${activeTab === 'escrows' ? 'active' : ''}`}
            onClick={() => setActiveTab('escrows')}
          >
            Escrow Pools & Actions
          </button>
          <button 
            className={`tab-btn ${activeTab === 'arbitration' ? 'active' : ''}`}
            onClick={() => setActiveTab('arbitration')}
          >
            AI Mediator Decisions
          </button>
          <button 
            className={`tab-btn ${activeTab === 'contract' ? 'active' : ''}`}
            onClick={() => setActiveTab('contract')}
          >
            Contract Python Source
          </button>
        </nav>

        {/* Tab 1: Escrow Pools & Actions */}
        {activeTab === 'escrows' && (
          <div className="dashboard-grid">
            {/* Forms Column */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
              
              {/* Create Escrow */}
              <div className="glass-card">
                {loading && loadingMessage.includes('escrow') && (
                  <div className="loading-overlay">
                    <div className="loading-ring"></div>
                    <div className="loading-text">{loadingMessage}</div>
                    <div className="loading-subtext">Executing on-chain transaction...</div>
                  </div>
                )}
                <h3 className="card-title">
                  <span className="card-title-icon"><PlusCircle size={22} /></span> Create Escrow Pool
                </h3>
                <form onSubmit={handleCreateEscrow}>
                  <div className="form-group">
                    <label className="form-label">Freelancer Wallet Address (EOA/Contract)</label>
                    <input
                      className="form-input"
                      value={freelancerAddress}
                      onChange={(e) => setFreelancerAddress(e.target.value)}
                      placeholder="e.g. 0x..."
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Locked Escrow Funds (GEN Tokens)</label>
                    <input
                      className="form-input"
                      type="number"
                      value={escrowAmount}
                      onChange={(e) => setEscrowAmount(e.target.value)}
                      placeholder="e.g. 100"
                      min="1"
                      required
                    />
                  </div>
                  <button className="btn btn-primary" type="submit" disabled={loading || !contractAddress}>
                    <Lock size={18} /> Lock Funds & Deploy Escrow
                  </button>
                </form>
              </div>

              {/* Submit Evidence */}
              <div className="glass-card" id="evidence-form-section">
                {loading && loadingMessage.includes('evidence') && (
                  <div className="loading-overlay">
                    <div className="loading-ring"></div>
                    <div className="loading-text">{loadingMessage}</div>
                    <div className="loading-subtext">Recording evidence URL on-chain...</div>
                  </div>
                )}
                <h3 className="card-title">
                  <span className="card-title-icon"><FileText size={22} /></span> Submit Dispute Evidence
                </h3>
                <form onSubmit={handleSubmitEvidence}>
                  <div className="form-group">
                    <label className="form-label">Target Escrow ID</label>
                    <input
                      className="form-input"
                      type="number"
                      value={targetEscrowId}
                      onChange={(e) => setTargetEscrowId(e.target.value)}
                      placeholder="e.g. 0"
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Evidence URL (Chat Log, Notion page, Email thread)</label>
                    <input
                      className="form-input"
                      value={evidenceUrl}
                      onChange={(e) => setEvidenceUrl(e.target.value)}
                      placeholder="e.g. https://public-evidence-logs.com/dispute"
                      required
                    />
                  </div>
                  <button className="btn btn-primary" type="submit" disabled={loading || !contractAddress}>
                    <FileText size={18} /> Log Evidence URL
                  </button>
                </form>
              </div>

            </div>

            {/* List Column */}
            <div className="glass-card">
              <h3 className="card-title">
                <span className="card-title-icon"><Users size={22} /></span> Active Escrow Pools
              </h3>
              
              {escrows.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-icon"><Lock size={40} /></div>
                  <p>No active escrow pools found.</p>
                  <p style={{ fontSize: '0.85rem' }}>Create a pool to lock tokens and define your Freelancer partner.</p>
                </div>
              ) : (
                <div className="list-container">
                  {escrows.map((e) => (
                    <div key={e.id} className="item-card">
                      <div className="item-header">
                        <div>
                          <div className="item-id">Escrow Pool #{e.id}</div>
                        </div>
                        <span className={`badge ${e.resolved ? 'badge-resolved' : 'badge-active'}`}>
                          {e.resolved ? 'Resolved & Paid' : 'Active / Disputed'}
                        </span>
                      </div>

                      <div className="item-parties">
                        <div className="party-block">
                          <strong>Client (Employer)</strong>
                          <span className="party-address">{e.client}</span>
                          {e.client_evidence ? (
                            <div className="party-evidence">
                              <a href={e.client_evidence} target="_blank" rel="noopener noreferrer">
                                Evidence Link <ExternalLink size={11} />
                              </a>
                            </div>
                          ) : (
                            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Evidence pending</span>
                          )}
                        </div>
                        <div className="party-block">
                          <strong>Freelancer (Partner)</strong>
                          <span className="party-address">{e.freelancer}</span>
                          {e.freelancer_evidence ? (
                            <div className="party-evidence">
                              <a href={e.freelancer_evidence} target="_blank" rel="noopener noreferrer">
                                Evidence Link <ExternalLink size={11} />
                              </a>
                            </div>
                          ) : (
                            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Evidence pending</span>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.5rem' }}>
                        <div className="pool-amount">
                          {e.balance} <span>GEN locked</span>
                        </div>
                        {!e.resolved && (
                          <div style={{ display: 'flex', gap: '0.5rem' }}>
                            <button 
                              className="btn btn-secondary" 
                              onClick={() => prepEvidenceForm(e.id)}
                              style={{ width: 'auto', padding: '0.5rem 1rem', fontSize: '0.85rem' }}
                            >
                              Add Evidence
                            </button>
                            <button 
                              className="btn btn-primary" 
                              onClick={() => handleResolveDispute(e.id)}
                              disabled={loading || (!e.client_evidence && !e.freelancer_evidence)}
                              style={{ width: 'auto', padding: '0.5rem 1rem', fontSize: '0.85rem' }}
                            >
                              Resolve
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

          </div>
        )}

        {/* Tab 2: AI Mediator Decisions */}
        {activeTab === 'arbitration' && (
          <div className="glass-card">
            <h3 className="card-title">
              <span className="card-title-icon"><Activity size={22} /></span> Impartial AI Arbitration Decisions
            </h3>
            
            {escrows.filter(e => e.resolved).length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon"><Scale size={40} /></div>
                <p>No settled arbitration logs logged yet.</p>
                <p style={{ fontSize: '0.85rem' }}>When a dispute is triggered, AI consensus determinations will appear here.</p>
              </div>
            ) : (
              <div className="list-container">
                {escrows.filter(e => e.resolved).map((e) => (
                  <div key={e.id} className="item-card">
                    <div className="item-header">
                      <div>
                        <div className="item-id">Escrow Resolution #{e.id}</div>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                          Client: {e.client} | Freelancer: {e.freelancer}
                        </div>
                      </div>
                      <span className="badge badge-resolved">Consensus Succeeded</span>
                    </div>

                    {/* Proportional gauges */}
                    <div className="split-visualizer">
                      <div className="split-gauge">
                        <span className="gauge-percentage client-gauge">{e.client_split}%</span>
                        <span className="gauge-label">Returned to Client</span>
                      </div>
                      <div className="split-gauge">
                        <span className="gauge-percentage freelancer-gauge">{e.freelancer_split}%</span>
                        <span className="gauge-label">Paid to Freelancer</span>
                      </div>
                    </div>

                    <div className="eval-details">
                      <div className="eval-row">
                        <span className="eval-label">Consensus Type:</span>
                        <span className="eval-value" style={{ color: 'var(--accent-green)', fontWeight: 600 }}>
                          Flexible Consensus on a Spectrum (Threshold &le; 10%)
                        </span>
                      </div>
                      <div className="eval-row">
                        <span className="eval-label">AI Arbitration Reason:</span>
                        <span className="eval-value" style={{ fontStyle: 'italic' }}>
                          "{e.reason}"
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Contract Source */}
        {activeTab === 'contract' && (
          <div className="glass-card">
            <h3 className="card-title">
              <span className="card-title-icon"><Terminal size={22} /></span> Intelligent Python Contract
            </h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem', marginBottom: '1.5rem', lineHeight: '1.5' }}>
              NegoBot Escrow leverages GenLayer's capability to run non-deterministic consensus logic. Validators independently scrape the submitted evidence URLs, parse communication logs, evaluate fault splits, and verify if the splits fall within an acceptable 10% tolerance limit.
            </p>
            
            <div className="code-header">
              <span className="code-title">negobotescrow.py</span>
              <span style={{ fontSize: '0.75rem', background: 'rgba(255,255,255,0.06)', padding: '0.25rem 0.5rem', borderRadius: '4px', color: 'var(--accent-cyan)' }}>
                Consensus on a Spectrum
              </span>
            </div>
            <div className="code-container">
              <pre className="code-block">
                <code>{CONTRACT_CODE}</code>
              </pre>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
