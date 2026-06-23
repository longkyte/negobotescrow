# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }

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
                prompt = f"""
                You are an expert AI Arbitrator and Mediator resolving a dispute between a Client and a Freelancer.
                You are provided with evidence and communication logs submitted by both parties.
                
                [Client Evidence]:
                {trunc_client}
                
                [Freelancer Evidence]:
                {trunc_freelancer}
                
                Analyze the evidence, timeline, psychology, scope changes, and missed deadlines.
                Determine the percentage split of the escrow funds that should be returned to the Client and paid to the Freelancer.
                The split percentages MUST be integers between 0 and 100, and they MUST add up to exactly 100.
                
                Respond ONLY with a JSON object in this exact schema:
                {{
                    "client_split_percentage": <integer from 0 to 100>,
                    "freelancer_split_percentage": <integer from 0 to 100>,
                    "reason": "<detailed mediation justification and fault analysis>"
                }}
                """
                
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
                    "reason": f"AI Arbitration execution failed: {str(e)}. Defaulting to 50-50 split."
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
        c_evidence = self.escrow_client_evidence[e_key].replace('"', '\\"').replace('\n', '\\n')
        f_evidence = self.escrow_freelancer_evidence[e_key].replace('"', '\\"').replace('\n', '\\n')
        resolved = "true" if self.escrow_resolved[e_key] else "false"
        c_split = str(self.escrow_client_split[e_key])
        f_split = str(self.escrow_freelancer_split[e_key])
        reason = self.escrow_reason[e_key].replace('"', '\\"').replace('\n', '\\n')
        
        return f'{{"client":"{client}","freelancer":"{freelancer}","balance":"{balance}","client_evidence":"{c_evidence}","freelancer_evidence":"{f_evidence}","resolved":{resolved},"client_split":{c_split},"freelancer_split":{f_split},"reason":"{reason}"}}'

    @gl.public.view
    def get_next_escrow_id(self) -> int:
        return int(self.next_escrow_id)
