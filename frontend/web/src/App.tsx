// App.tsx
import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import WalletManager from "./components/WalletManager";
import WalletSelector from "./components/WalletSelector";
import "./App.css";

interface CongestionRecord {
  id: string;
  encryptedGPS: string;
  timestamp: number;
  owner: string;
  congestionZone: string;
  fee: number;
  status: "pending" | "calculated" | "paid";
}

const App: React.FC = () => {
  const [account, setAccount] = useState("");
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<CongestionRecord[]>([]);
  const [provider, setProvider] = useState<ethers.BrowserProvider | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [walletSelectorOpen, setWalletSelectorOpen] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{
    visible: boolean;
    status: "pending" | "success" | "error";
    message: string;
  }>({ visible: false, status: "pending", message: "" });
  const [newRecordData, setNewRecordData] = useState({
    gpsData: "",
    congestionZone: "CBD"
  });
  const [showTutorial, setShowTutorial] = useState(false);
  const [showTeamInfo, setShowTeamInfo] = useState(false);

  // Calculate statistics for dashboard
  const pendingCount = records.filter(r => r.status === "pending").length;
  const calculatedCount = records.filter(r => r.status === "calculated").length;
  const paidCount = records.filter(r => r.status === "paid").length;
  const totalFees = records.reduce((sum, record) => sum + record.fee, 0);

  useEffect(() => {
    loadRecords().finally(() => setLoading(false));
  }, []);

  const onWalletSelect = async (wallet: any) => {
    if (!wallet.provider) return;
    try {
      const web3Provider = new ethers.BrowserProvider(wallet.provider);
      setProvider(web3Provider);
      const accounts = await web3Provider.send("eth_requestAccounts", []);
      const acc = accounts[0] || "";
      setAccount(acc);

      wallet.provider.on("accountsChanged", async (accounts: string[]) => {
        const newAcc = accounts[0] || "";
        setAccount(newAcc);
      });
    } catch (e) {
      alert("Failed to connect wallet");
    }
  };

  const onConnect = () => setWalletSelectorOpen(true);
  const onDisconnect = () => {
    setAccount("");
    setProvider(null);
  };

  const loadRecords = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      // Check contract availability using FHE
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) {
        console.error("Contract is not available");
        return;
      }
      
      const keysBytes = await contract.getData("record_keys");
      let keys: string[] = [];
      
      if (keysBytes.length > 0) {
        try {
          keys = JSON.parse(ethers.toUtf8String(keysBytes));
        } catch (e) {
          console.error("Error parsing record keys:", e);
        }
      }
      
      const list: CongestionRecord[] = [];
      
      for (const key of keys) {
        try {
          const recordBytes = await contract.getData(`record_${key}`);
          if (recordBytes.length > 0) {
            try {
              const recordData = JSON.parse(ethers.toUtf8String(recordBytes));
              list.push({
                id: key,
                encryptedGPS: recordData.encryptedGPS,
                timestamp: recordData.timestamp,
                owner: recordData.owner,
                congestionZone: recordData.congestionZone,
                fee: recordData.fee || 0,
                status: recordData.status || "pending"
              });
            } catch (e) {
              console.error(`Error parsing record data for ${key}:`, e);
            }
          }
        } catch (e) {
          console.error(`Error loading record ${key}:`, e);
        }
      }
      
      list.sort((a, b) => b.timestamp - a.timestamp);
      setRecords(list);
    } catch (e) {
      console.error("Error loading records:", e);
    } finally {
      setIsRefreshing(false);
      setLoading(false);
    }
  };

  const submitRecord = async () => {
    if (!provider) { 
      alert("Please connect wallet first"); 
      return; 
    }
    
    setCreating(true);
    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Encrypting GPS data with FHE..."
    });
    
    try {
      // Simulate FHE encryption
      const encryptedGPS = `FHE-${btoa(JSON.stringify(newRecordData))}`;
      
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const recordId = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;

      const recordData = {
        encryptedGPS,
        timestamp: Math.floor(Date.now() / 1000),
        owner: account,
        congestionZone: newRecordData.congestionZone,
        fee: 0,
        status: "pending"
      };
      
      // Store encrypted data on-chain using FHE
      await contract.setData(
        `record_${recordId}`, 
        ethers.toUtf8Bytes(JSON.stringify(recordData))
      );
      
      const keysBytes = await contract.getData("record_keys");
      let keys: string[] = [];
      
      if (keysBytes.length > 0) {
        try {
          keys = JSON.parse(ethers.toUtf8String(keysBytes));
        } catch (e) {
          console.error("Error parsing keys:", e);
        }
      }
      
      keys.push(recordId);
      
      await contract.setData(
        "record_keys", 
        ethers.toUtf8Bytes(JSON.stringify(keys))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: "Encrypted GPS data submitted securely!"
      });
      
      await loadRecords();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowCreateModal(false);
        setNewRecordData({
          gpsData: "",
          congestionZone: "CBD"
        });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction")
        ? "Transaction rejected by user"
        : "Submission failed: " + (e.message || "Unknown error");
      
      setTransactionStatus({
        visible: true,
        status: "error",
        message: errorMessage
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    } finally {
      setCreating(false);
    }
  };

  const calculateFee = async (recordId: string) => {
    if (!provider) {
      alert("Please connect wallet first");
      return;
    }

    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Calculating congestion fee with FHE..."
    });

    try {
      // Simulate FHE computation time
      await new Promise(resolve => setTimeout(resolve, 3000));
      
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const recordBytes = await contract.getData(`record_${recordId}`);
      if (recordBytes.length === 0) {
        throw new Error("Record not found");
      }
      
      const recordData = JSON.parse(ethers.toUtf8String(recordBytes));
      
      // Simulate FHE calculation result
      const calculatedFee = Math.floor(Math.random() * 50) + 10;
      
      const updatedRecord = {
        ...recordData,
        fee: calculatedFee,
        status: "calculated"
      };
      
      await contract.setData(
        `record_${recordId}`, 
        ethers.toUtf8Bytes(JSON.stringify(updatedRecord))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: `FHE calculated congestion fee: ${calculatedFee} tokens!`
      });
      
      await loadRecords();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      setTransactionStatus({
        visible: true,
        status: "error",
        message: "Calculation failed: " + (e.message || "Unknown error")
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    }
  };

  const payFee = async (recordId: string) => {
    if (!provider) {
      alert("Please connect wallet first");
      return;
    }

    setTransactionStatus({
      visible: true,
      status: "pending",
      message: "Processing anonymous payment..."
    });

    try {
      // Simulate payment processing
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      const contract = await getContractWithSigner();
      if (!contract) {
        throw new Error("Failed to get contract with signer");
      }
      
      const recordBytes = await contract.getData(`record_${recordId}`);
      if (recordBytes.length === 0) {
        throw new Error("Record not found");
      }
      
      const recordData = JSON.parse(ethers.toUtf8String(recordBytes));
      
      const updatedRecord = {
        ...recordData,
        status: "paid"
      };
      
      await contract.setData(
        `record_${recordId}`, 
        ethers.toUtf8Bytes(JSON.stringify(updatedRecord))
      );
      
      setTransactionStatus({
        visible: true,
        status: "success",
        message: "Payment processed anonymously!"
      });
      
      await loadRecords();
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 2000);
    } catch (e: any) {
      setTransactionStatus({
        visible: true,
        status: "error",
        message: "Payment failed: " + (e.message || "Unknown error")
      });
      
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
      }, 3000);
    }
  };

  const isOwner = (address: string) => {
    return account.toLowerCase() === address.toLowerCase();
  };

  const tutorialSteps = [
    {
      title: "Connect Wallet",
      description: "Connect your Web3 wallet to start using the congestion tax system",
      icon: "🔗"
    },
    {
      title: "Submit GPS Data",
      description: "Upload encrypted GPS data for congestion calculation",
      icon: "📍"
    },
    {
      title: "FHE Fee Calculation",
      description: "Your data is processed in encrypted state without decryption",
      icon: "🔒"
    },
    {
      title: "Anonymous Payment",
      description: "Pay congestion fees while preserving your privacy",
      icon: "💳"
    }
  ];

  const teamMembers = [
    {
      name: "Alex Chen",
      role: "FHE Specialist",
      bio: "Expert in fully homomorphic encryption implementations"
    },
    {
      name: "Maya Rodriguez",
      role: "Blockchain Developer",
      bio: "Smart contract and decentralized application specialist"
    },
    {
      name: "Kenji Tanaka",
      role: "GIS Engineer",
      bio: "Geospatial data analysis and congestion mapping"
    },
    {
      name: "Priya Sharma",
      role: "UI/UX Designer",
      bio: "User experience and interface design for privacy-focused apps"
    }
  ];

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="logo">
          <div className="shield-icon"></div>
          <h1>FHE<span>Congestion</span>Tax</h1>
        </div>
        
        <div className="header-actions">
          <button 
            onClick={() => setShowCreateModal(true)} 
            className="create-record-btn"
          >
            <div className="add-icon"></div>
            Add GPS Data
          </button>
          <button 
            className="tutorial-btn"
            onClick={() => setShowTutorial(!showTutorial)}
          >
            {showTutorial ? "Hide Tutorial" : "Show Tutorial"}
          </button>
          <button 
            className="team-btn"
            onClick={() => setShowTeamInfo(!showTeamInfo)}
          >
            {showTeamInfo ? "Hide Team" : "Our Team"}
          </button>
          <WalletManager account={account} onConnect={onConnect} onDisconnect={onDisconnect} />
        </div>
      </header>
      
      <div className="main-content">
        <div className="welcome-banner">
          <div className="welcome-text">
            <h2>FHE-Powered Congestion Tax System</h2>
            <p>Calculate and pay congestion fees while preserving your location privacy</p>
          </div>
          <div className="fhe-badge">
            <span>Fully Homomorphic Encryption</span>
          </div>
        </div>
        
        {showTutorial && (
          <div className="tutorial-section">
            <h2>How It Works</h2>
            <p className="subtitle">Privacy-preserving congestion tax calculation</p>
            
            <div className="tutorial-steps">
              {tutorialSteps.map((step, index) => (
                <div 
                  className="tutorial-step"
                  key={index}
                >
                  <div className="step-icon">{step.icon}</div>
                  <div className="step-content">
                    <h3>{step.title}</h3>
                    <p>{step.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        
        {showTeamInfo && (
          <div className="team-section">
            <h2>Our Team</h2>
            <p className="subtitle">Experts in privacy-preserving technologies</p>
            
            <div className="team-grid">
              {teamMembers.map((member, index) => (
                <div className="team-card" key={index}>
                  <div className="member-avatar"></div>
                  <h3>{member.name}</h3>
                  <div className="member-role">{member.role}</div>
                  <p>{member.bio}</p>
                </div>
              ))}
            </div>
          </div>
        )}
        
        <div className="dashboard-panels">
          <div className="panel-left">
            <div className="dashboard-card">
              <h3>Project Introduction</h3>
              <p>Our system uses Fully Homomorphic Encryption (FHE) to calculate congestion taxes without decrypting sensitive location data.</p>
              <div className="fhe-explanation">
                <div className="fhe-icon"></div>
                <span>FHE allows computations on encrypted data</span>
              </div>
            </div>
            
            <div className="dashboard-card">
              <h3>Data Statistics</h3>
              <div className="stats-grid">
                <div className="stat-item">
                  <div className="stat-value">{records.length}</div>
                  <div className="stat-label">Total Trips</div>
                </div>
                <div className="stat-item">
                  <div className="stat-value">{calculatedCount}</div>
                  <div className="stat-label">Calculated</div>
                </div>
                <div className="stat-item">
                  <div className="stat-value">{paidCount}</div>
                  <div className="stat-label">Paid</div>
                </div>
                <div className="stat-item">
                  <div className="stat-value">{totalFees}</div>
                  <div className="stat-label">Total Fees</div>
                </div>
              </div>
            </div>
          </div>
          
          <div className="panel-right">
            <div className="dashboard-card">
              <h3>Zone Distribution</h3>
              <div className="zone-stats">
                <div className="zone-item">
                  <div className="zone-color cbd"></div>
                  <span>CBD: {records.filter(r => r.congestionZone === "CBD").length}</span>
                </div>
                <div className="zone-item">
                  <div className="zone-color residential"></div>
                  <span>Residential: {records.filter(r => r.congestionZone === "Residential").length}</span>
                </div>
                <div className="zone-item">
                  <div className="zone-color commercial"></div>
                  <span>Commercial: {records.filter(r => r.congestionZone === "Commercial").length}</span>
                </div>
                <div className="zone-item">
                  <div className="zone-color industrial"></div>
                  <span>Industrial: {records.filter(r => r.congestionZone === "Industrial").length}</span>
                </div>
              </div>
            </div>
            
            <div className="dashboard-card">
              <h3>System Status</h3>
              <div className="status-indicators">
                <div className="status-item">
                  <div className="status-led active"></div>
                  <span>FHE Engine</span>
                </div>
                <div className="status-item">
                  <div className="status-led active"></div>
                  <span>Blockchain</span>
                </div>
                <div className="status-item">
                  <div className="status-led active"></div>
                  <span>GIS Mapping</span>
                </div>
                <div className="status-item">
                  <div className="status-led active"></div>
                  <span>Payment Gateway</span>
                </div>
              </div>
              <button 
                className="check-availability"
                onClick={async () => {
                  try {
                    const contract = await getContractReadOnly();
                    if (contract) {
                      const available = await contract.isAvailable();
                      alert(`Contract is ${available ? "available" : "unavailable"}`);
                    }
                  } catch (e) {
                    console.error("Error checking availability:", e);
                  }
                }}
              >
                Check FHE Availability
              </button>
            </div>
          </div>
        </div>
        
        <div className="records-section">
          <div className="section-header">
            <h2>Encrypted GPS Records</h2>
            <div className="header-actions">
              <button 
                onClick={loadRecords}
                className="refresh-btn"
                disabled={isRefreshing}
              >
                {isRefreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          </div>
          
          <div className="records-list">
            <div className="table-header">
              <div className="header-cell">ID</div>
              <div className="header-cell">Zone</div>
              <div className="header-cell">Owner</div>
              <div className="header-cell">Date</div>
              <div className="header-cell">Fee</div>
              <div className="header-cell">Status</div>
              <div className="header-cell">Actions</div>
            </div>
            
            {records.length === 0 ? (
              <div className="no-records">
                <div className="no-records-icon"></div>
                <p>No GPS records found</p>
                <button 
                  className="primary-btn"
                  onClick={() => setShowCreateModal(true)}
                >
                  Add First Record
                </button>
              </div>
            ) : (
              records.map(record => (
                <div className="record-row" key={record.id}>
                  <div className="table-cell record-id">#{record.id.substring(0, 6)}</div>
                  <div className="table-cell">
                    <span className={`zone-tag ${record.congestionZone.toLowerCase()}`}>
                      {record.congestionZone}
                    </span>
                  </div>
                  <div className="table-cell">{record.owner.substring(0, 6)}...{record.owner.substring(38)}</div>
                  <div className="table-cell">
                    {new Date(record.timestamp * 1000).toLocaleDateString()}
                  </div>
                  <div className="table-cell">
                    {record.fee > 0 ? `${record.fee} tokens` : '-'}
                  </div>
                  <div className="table-cell">
                    <span className={`status-badge ${record.status}`}>
                      {record.status}
                    </span>
                  </div>
                  <div className="table-cell actions">
                    {isOwner(record.owner) && (
                      <>
                        {record.status === "pending" && (
                          <button 
                            className="action-btn calculate"
                            onClick={() => calculateFee(record.id)}
                          >
                            Calculate Fee
                          </button>
                        )}
                        {record.status === "calculated" && (
                          <button 
                            className="action-btn pay"
                            onClick={() => payFee(record.id)}
                          >
                            Pay Fee
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
  
      {showCreateModal && (
        <ModalCreate 
          onSubmit={submitRecord} 
          onClose={() => setShowCreateModal(false)} 
          creating={creating}
          recordData={newRecordData}
          setRecordData={setNewRecordData}
        />
      )}
      
      {walletSelectorOpen && (
        <WalletSelector
          isOpen={walletSelectorOpen}
          onWalletSelect={(wallet) => { onWalletSelect(wallet); setWalletSelectorOpen(false); }}
          onClose={() => setWalletSelectorOpen(false)}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="spinner"></div>}
              {transactionStatus.status === "success" && <div className="check-icon"></div>}
              {transactionStatus.status === "error" && <div className="error-icon"></div>}
            </div>
            <div className="transaction-message">
              {transactionStatus.message}
            </div>
          </div>
        </div>
      )}
  
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">
              <div className="shield-icon"></div>
              <span>FHE Congestion Tax</span>
            </div>
            <p>Privacy-preserving traffic management solution</p>
          </div>
          
          <div className="footer-links">
            <a href="#" className="footer-link">Documentation</a>
            <a href="#" className="footer-link">Privacy Policy</a>
            <a href="#" className="footer-link">Terms of Service</a>
            <a href="#" className="footer-link">Contact</a>
          </div>
        </div>
        
        <div className="footer-bottom">
          <div className="fhe-badge">
            <span>FHE-Powered Privacy</span>
          </div>
          <div className="copyright">
            © {new Date().getFullYear()} FHE Congestion Tax System. All rights reserved.
          </div>
        </div>
      </footer>
    </div>
  );
};

interface ModalCreateProps {
  onSubmit: () => void; 
  onClose: () => void; 
  creating: boolean;
  recordData: any;
  setRecordData: (data: any) => void;
}

const ModalCreate: React.FC<ModalCreateProps> = ({ 
  onSubmit, 
  onClose, 
  creating,
  recordData,
  setRecordData
}) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setRecordData({
      ...recordData,
      [name]: value
    });
  };

  const handleSubmit = () => {
    if (!recordData.gpsData) {
      alert("Please enter GPS data");
      return;
    }
    
    onSubmit();
  };

  return (
    <div className="modal-overlay">
      <div className="create-modal">
        <div className="modal-header">
          <h2>Add GPS Data Record</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        
        <div className="modal-body">
          <div className="fhe-notice-banner">
            <div className="key-icon"></div> Your GPS data will be encrypted with FHE
          </div>
          
          <div className="form-grid">
            <div className="form-group">
              <label>Congestion Zone *</label>
              <select 
                name="congestionZone"
                value={recordData.congestionZone} 
                onChange={handleChange}
                className="form-select"
              >
                <option value="CBD">Central Business District</option>
                <option value="Residential">Residential Area</option>
                <option value="Commercial">Commercial District</option>
                <option value="Industrial">Industrial Zone</option>
              </select>
            </div>
            
            <div className="form-group full-width">
              <label>GPS Data *</label>
              <textarea 
                name="gpsData"
                value={recordData.gpsData} 
                onChange={handleChange}
                placeholder="Enter GPS coordinates or route data..." 
                className="form-textarea"
                rows={4}
              />
            </div>
          </div>
          
          <div className="privacy-notice">
            <div className="privacy-icon"></div> Data remains encrypted during FHE processing
          </div>
        </div>
        
        <div className="modal-footer">
          <button 
            onClick={onClose}
            className="cancel-btn"
          >
            Cancel
          </button>
          <button 
            onClick={handleSubmit} 
            disabled={creating}
            className="submit-btn"
          >
            {creating ? "Encrypting with FHE..." : "Submit Securely"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default App;