"use client";

import React, { useState, useRef, useEffect } from 'react';
import { Upload, Download, Copy, Check, AlertCircle, X } from 'lucide-react';

const FileTransfer = () => {
    const [mode, setMode] = useState<'send' | 'receive' | null>(null);
    const [connectionState, setConnectionState] = useState<string>('disconnected');
    const [offer, setOffer] = useState<string>('');
    const [answer, setAnswer] = useState<string>('');
    const [remoteOffer, setRemoteOffer] = useState<string>('');
    const [file, setFile] = useState<File | null>(null);
    const [transferProgress, setTransferProgress] = useState<number>(0);
    const [transferSpeed, setTransferSpeed] = useState<number>(0);
    const [receivedFile, setReceivedFile] = useState<{name: string, size: number, blob: Blob} | null>(null);
    const [copied, setCopied] = useState<boolean>(false);
    const [error, setError] = useState<string>('');

    const pcRef = useRef<RTCPeerConnection | null>(null);
    const dataChannelRef = useRef<RTCDataChannel | null>(null);
    const fileReaderRef = useRef<FileReader | null>(null);
    const receivedBuffersRef = useRef<ArrayBuffer[]>([]);
    const receivedSizeRef = useRef<number>(0);
    const fileSizeRef = useRef<number>(0);
    const fileNameRef = useRef<string>('');
    const fileTypeRef = useRef<string>('');
    const startTimeRef = useRef(0);
    const lastUpdateRef = useRef(0);

    const CHUNK_SIZE = 16384;

    const iceServers = {
        iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun2.l.google.com:19302' }
        ]
    };

    useEffect(() => {
        return () => {
            cleanup();
        };
    }, []);

    const cleanup = () => {
        if (dataChannelRef.current) {
            dataChannelRef.current.close();
            dataChannelRef.current = null;
        }
        if (pcRef.current) {
            pcRef.current.close();
            pcRef.current = null;
        }
        receivedBuffersRef.current = [];
        receivedSizeRef.current = 0;
    };

    const createPeerConnection = () => {
        const pc = new RTCPeerConnection(iceServers);

        pc.oniceconnectionstatechange = () => {
            console.log('ICE connection state:', pc.iceConnectionState);
            setConnectionState(pc.iceConnectionState);
            if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
                setError('Connection lost. Please restart the transfer.');
            }
        };

        pc.onconnectionstatechange = () => {
            console.log('Connection state:', pc.connectionState);
            setConnectionState(pc.iceConnectionState);
        }

        pc.onicegatheringstatechange = () => {
            console.log('ICE gathering state:', pc.iceGatheringState);
        };


        pc.onicecandidate = (event: RTCPeerConnectionIceEvent) => {
            if (event.candidate === null) {
                // All ICE candidates have been gathered
                const localDesc = pc.localDescription;
                if (mode === 'send') {
                    setOffer(JSON.stringify(localDesc));
                } else if (mode === 'receive') {
                    setAnswer(JSON.stringify(localDesc));
                }
            }
        };

        return pc;
    };

    const startSender = async () => {
        try {
            cleanup();
            setMode('send');
            setError('');

            const pc = createPeerConnection();
            pcRef.current = pc;

            const dataChannel = pc.createDataChannel('fileTransfer', { ordered: true });
            dataChannelRef.current = dataChannel;

            dataChannel.bufferedAmountLowThreshold = 65535;

            dataChannel.onopen = () => setConnectionState('connected');
            dataChannel.onerror = (err: Event) => setError('Data channel error: ' + err.type);

            const offerDesc = await pc.createOffer();
            await pc.setLocalDescription(offerDesc);

            // Wait until ICE gathering completes
            await new Promise<void>((resolve) => {
                if (pc.iceGatheringState === 'complete') {
                    resolve();
                } else {
                    const checkState = () => {
                        if (pc.iceGatheringState === 'complete') {
                            pc.removeEventListener('icegatheringstatechange', checkState);
                            resolve();
                        }
                    };
                    pc.addEventListener('icegatheringstatechange', checkState);
                }
            });

            // Now localDescription includes all ICE candidates
            setOffer(JSON.stringify(pc.localDescription));

        } catch (err: any) {
            setError('Failed to create sender: ' + err.message);
        }
    };


    const startReceiver = async () => {
        try {
            cleanup();
            setMode('receive');
            setError('');

            const pc = createPeerConnection();
            pcRef.current = pc;

            pc.ondatachannel = (event: RTCDataChannelEvent) => {
                const dataChannel = event.channel;
                dataChannelRef.current = dataChannel;

                dataChannel.onopen = () => {
                    setConnectionState('connected');
                };

                dataChannel.onmessage = handleReceiveMessage;

                dataChannel.onerror = (err: Event) => {
                    setError('Data channel error: ' + err.type);
                };
            };

        } catch (err: Error | any) {
            setError('Failed to create receiver: ' + err.message);
        }
    };

    const setRemoteOfferAndCreateAnswer = async () => {
        try {
            if (!remoteOffer) {
                setError('Please paste the offer first');
                return;
            }

            const pc = pcRef.current;
            const offerDesc = JSON.parse(remoteOffer);
            await pc!.setRemoteDescription(new RTCSessionDescription(offerDesc));

            const answerDesc = await pc!.createAnswer();
            await pc!.setLocalDescription(answerDesc);

            // ✅ Wait until all ICE candidates are gathered
            await new Promise<void>((resolve) => {
                if (pc!.iceGatheringState === 'complete') return resolve();
                pc!.addEventListener('icegatheringstatechange', function check() {
                    if (pc!.iceGatheringState === 'complete') {
                        pc!.removeEventListener('icegatheringstatechange', check);
                        resolve();
                    }
                });
            });

            // ✅ Save the full answer (for copying)
            setAnswer(JSON.stringify(pc!.localDescription));

        } catch (err: Error | any) {
            setError('Failed to process offer: ' + err.message);
        }
    };


    const setRemoteAnswer = async () => {
        try {
            if (!remoteOffer) {
                setError('Please paste the answer first');
                return;
            }

            const answerDesc = JSON.parse(remoteOffer);
            await pcRef.current!.setRemoteDescription(new RTCSessionDescription(answerDesc));

        } catch (err: Error | any) {
            setError('Failed to process answer: ' + err.message);
        }
    };

    const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
        const selectedFile = event.target.files?.[0];
        if (selectedFile) {
            setFile(selectedFile);
            setTransferProgress(0);
        }
    };

    const sendFile = async () => {
        if (!file || !dataChannelRef.current || dataChannelRef.current.readyState !== 'open') {
            setError('Please wait for connection to be established');
            return;
        }

        try {
            const metadata = {
                type: 'metadata',
                name: file.name,
                size: file.size,
                mimeType: file.type
            };

            dataChannelRef.current.send(JSON.stringify(metadata));

            startTimeRef.current = Date.now();
            lastUpdateRef.current = Date.now();
            let offset = 0;

            const sendChunk = () => {
                if (offset >= file.size) {
                    setTransferProgress(100);
                    dataChannelRef.current!.send(JSON.stringify({ type: 'end' }));
                    return;
                }

                if (dataChannelRef.current!.bufferedAmount > dataChannelRef.current!.bufferedAmountLowThreshold) {
                    dataChannelRef.current!.addEventListener('bufferedamountlow', () => {
                        sendChunk();
                    }, { once: true });
                    return;
                }

                const chunk = file.slice(offset, offset + CHUNK_SIZE);
                const reader = new FileReader();

                reader.onload = (e) => {
                    if (e.target?.result && dataChannelRef.current) {
                        dataChannelRef.current.send(e.target.result as ArrayBuffer);
                    }
                    offset += CHUNK_SIZE;

                    const progress = Math.min((offset / file.size) * 100, 100);
                    setTransferProgress(progress);

                    const now = Date.now();
                    if (now - lastUpdateRef.current > 500) {
                        const elapsed = (now - startTimeRef.current) / 1000;
                        const speed = (offset / elapsed / 1024 / 1024).toFixed(2);
                        setTransferSpeed(parseFloat(speed));
                        lastUpdateRef.current = now;
                    }

                    sendChunk();
                };

                reader.readAsArrayBuffer(chunk);
            };

            sendChunk();

        } catch (err: Error | any) {
            setError('Failed to send file: ' + err.message);
        }
    };

    const handleReceiveMessage = (event: MessageEvent) => {
        if (typeof event.data === 'string') {
            const message = JSON.parse(event.data);

            if (message.type === 'metadata') {
                fileNameRef.current = message.name;
                fileSizeRef.current = message.size;
                fileTypeRef.current = message.mimeType;
                receivedBuffersRef.current = [];
                receivedSizeRef.current = 0;
                startTimeRef.current = Date.now();
                lastUpdateRef.current = Date.now();
            } else if (message.type === 'end') {
                const blob = new Blob(receivedBuffersRef.current, { type: fileTypeRef.current });
                setReceivedFile({
                    name: fileNameRef.current,
                    size: fileSizeRef.current,
                    blob: blob
                });
                setTransferProgress(100);
            }
        } else {
            receivedBuffersRef.current.push(event.data);
            receivedSizeRef.current += event.data.byteLength;

            const progress = (receivedSizeRef.current / fileSizeRef.current) * 100;
            setTransferProgress(progress);

            const now = Date.now();
            if (now - lastUpdateRef.current > 500) {
                const elapsed = (now - startTimeRef.current) / 1000;
                const speed = (receivedSizeRef.current / elapsed / 1024 / 1024).toFixed(2);
                setTransferSpeed(parseFloat(speed));
                lastUpdateRef.current = now;
            }
        }
    };

    const downloadReceivedFile = () => {
        if (!receivedFile) return;

        const url = URL.createObjectURL(receivedFile.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = receivedFile.name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const reset = () => {
        cleanup();
        setMode(null);
        setConnectionState('disconnected');
        setOffer('');
        setAnswer('');
        setRemoteOffer('');
        setFile(null);
        setTransferProgress(0);
        setTransferSpeed(0);
        setReceivedFile(null);
        setError('');
    };

    if (!mode) {
        return (
            <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
                <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full">
                    <h1 className="text-3xl font-bold text-gray-800 mb-2 text-center">
                        P2P File Transfer
                    </h1>
                    <p className="text-gray-600 mb-8 text-center">
                        Secure peer-to-peer file sharing using WebRTC
                    </p>

                    <div className="space-y-4">
                        <button
                            onClick={startSender}
                            className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-4 px-6 rounded-lg flex items-center justify-center gap-3 transition-colors"
                        >
                            <Upload size={24} />
                            Send File
                        </button>

                        <button
                            onClick={startReceiver}
                            className="w-full bg-green-600 hover:bg-green-700 text-white font-semibold py-4 px-6 rounded-lg flex items-center justify-center gap-3 transition-colors"
                        >
                            <Download size={24} />
                            Receive File
                        </button>
                    </div>

                    <div className="mt-8 p-4 bg-blue-50 rounded-lg">
                        <p className="text-sm text-gray-700">
                            <strong>How it works:</strong><br/>
                            1. Sender creates an offer<br/>
                            2. Receiver pastes offer and creates answer<br/>
                            3. Sender pastes answer to establish connection<br/>
                            4. Files transfer directly between devices
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-4">
            <div className="max-w-4xl mx-auto">
                <div className="bg-white rounded-2xl shadow-xl p-6 mb-4">
                    <div className="flex justify-between items-center mb-4">
                        <h1 className="text-2xl font-bold text-gray-800">
                            {mode === 'send' ? 'Send File' : 'Receive File'}
                        </h1>
                        <button
                            onClick={reset}
                            className="text-gray-500 hover:text-gray-700"
                        >
                            <X size={24} />
                        </button>
                    </div>

                    <div className="flex items-center gap-2 mb-4">
                        <div className={`w-3 h-3 rounded-full ${
                            connectionState === 'connected' ? 'bg-green-500' :
                                connectionState === 'connecting' ? 'bg-yellow-500' :
                                    'bg-red-500'
                        }`}></div>
                        <span className="text-sm font-medium text-gray-700">
              {connectionState === 'connected' ? 'Connected' :
                  connectionState === 'connecting' ? 'Connecting...' :
                      'Disconnected'}
            </span>
                    </div>

                    {error && (
                        <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2">
                            <AlertCircle className="text-red-600 flex-shrink-0 mt-0.5" size={20} />
                            <p className="text-sm text-red-800">{error}</p>
                        </div>
                    )}

                    {mode === 'send' && (
                        <div className="space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-2">
                                    Step 1: Your Offer (share with receiver)
                                </label>
                                <div className="relative">
                  <textarea
                      readOnly
                      value={offer}
                      placeholder="Waiting for offer generation..."
                      className="w-full h-32 p-3 border border-gray-300 rounded-lg font-mono text-xs resize-none"
                  />
                                    {offer && (
                                        <button
                                            onClick={() => copyToClipboard(offer)}
                                            className="absolute top-2 right-2 p-2 bg-indigo-600 text-white rounded hover:bg-indigo-700"
                                        >
                                            {copied ? <Check size={16} /> : <Copy size={16} />}
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-2">
                                    Step 2: Paste Answer from Receiver
                                </label>
                                <textarea
                                    value={remoteOffer}
                                    onChange={(e) => setRemoteOffer(e.target.value)}
                                    placeholder="Paste the answer from the receiver here..."
                                    className="w-full h-32 p-3 border border-gray-300 rounded-lg font-mono text-xs resize-none"
                                />
                                <button
                                    onClick={setRemoteAnswer}
                                    disabled={!remoteOffer}
                                    className="mt-2 w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-300 text-white font-semibold py-2 px-4 rounded-lg transition-colors"
                                >
                                    Establish Connection
                                </button>
                            </div>

                            {connectionState === 'connected' && (
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-2">
                                        Step 3: Select and Send File
                                    </label>
                                    <input
                                        type="file"
                                        onChange={handleFileSelect}
                                        className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100"
                                    />

                                    {file && (
                                        <div className="mt-4">
                                            <p className="text-sm text-gray-600 mb-2">
                                                {file.name} ({(file.size / 1024 / 1024).toFixed(2)} MB)
                                            </p>
                                            <button
                                                onClick={sendFile}
                                                disabled={transferProgress > 0 && transferProgress < 100}
                                                className="w-full bg-green-600 hover:bg-green-700 disabled:bg-gray-300 text-white font-semibold py-2 px-4 rounded-lg transition-colors"
                                            >
                                                {transferProgress > 0 && transferProgress < 100 ? 'Sending...' : 'Send File'}
                                            </button>
                                        </div>
                                    )}

                                    {transferProgress > 0 && (
                                        <div className="mt-4">
                                            <div className="flex justify-between text-sm text-gray-600 mb-1">
                                                <span>Progress: {transferProgress.toFixed(1)}%</span>
                                                <span>{transferSpeed} MB/s</span>
                                            </div>
                                            <div className="w-full bg-gray-200 rounded-full h-2">
                                                <div
                                                    className="bg-indigo-600 h-2 rounded-full transition-all"
                                                    style={{ width: `${transferProgress}%` }}
                                                ></div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    {mode === 'receive' && (
                        <div className="space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-gray-700 mb-2">
                                    Step 1: Paste Offer from Sender
                                </label>
                                <textarea
                                    value={remoteOffer}
                                    onChange={(e) => setRemoteOffer(e.target.value)}
                                    placeholder="Paste the offer from the sender here..."
                                    className="w-full h-32 p-3 border border-gray-300 rounded-lg font-mono text-xs resize-none"
                                />
                                <button
                                    onClick={setRemoteOfferAndCreateAnswer}
                                    disabled={!remoteOffer}
                                    className="mt-2 w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-gray-300 text-white font-semibold py-2 px-4 rounded-lg transition-colors"
                                >
                                    Generate Answer
                                </button>
                            </div>

                            {answer && (
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-2">
                                        Step 2: Your Answer (share with sender)
                                    </label>
                                    <div className="relative">
                    <textarea
                        readOnly
                        value={answer}
                        className="w-full h-32 p-3 border border-gray-300 rounded-lg font-mono text-xs resize-none"
                    />
                                        <button
                                            onClick={() => copyToClipboard(answer)}
                                            className="absolute top-2 right-2 p-2 bg-indigo-600 text-white rounded hover:bg-indigo-700"
                                        >
                                            {copied ? <Check size={16} /> : <Copy size={16} />}
                                        </button>
                                    </div>
                                </div>
                            )}

                            {connectionState === 'connected' && (
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-2">
                                        Step 3: Waiting for File
                                    </label>

                                    {transferProgress > 0 && !receivedFile && (
                                        <div>
                                            <div className="flex justify-between text-sm text-gray-600 mb-1">
                                                <span>Receiving: {transferProgress.toFixed(1)}%</span>
                                                <span>{transferSpeed} MB/s</span>
                                            </div>
                                            <div className="w-full bg-gray-200 rounded-full h-2">
                                                <div
                                                    className="bg-green-600 h-2 rounded-full transition-all"
                                                    style={{ width: `${transferProgress}%` }}
                                                ></div>
                                            </div>
                                        </div>
                                    )}

                                    {receivedFile && (
                                        <div className="p-4 bg-green-50 border border-green-200 rounded-lg">
                                            <p className="text-sm font-medium text-green-800 mb-2">
                                                File received successfully!
                                            </p>
                                            <p className="text-sm text-gray-600 mb-4">
                                                {receivedFile.name} ({(receivedFile.size / 1024 / 1024).toFixed(2)} MB)
                                            </p>
                                            <button
                                                onClick={downloadReceivedFile}
                                                className="w-full bg-green-600 hover:bg-green-700 text-white font-semibold py-2 px-4 rounded-lg transition-colors flex items-center justify-center gap-2"
                                            >
                                                <Download size={20} />
                                                Download File
                                            </button>
                                        </div>
                                    )}

                                    {!transferProgress && (
                                        <div className="p-4 bg-gray-50 border border-gray-200 rounded-lg text-center text-gray-600">
                                            Ready to receive file...
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                <div className="bg-white rounded-lg shadow p-4">
                    <h3 className="font-semibold text-gray-800 mb-2">Security Notes</h3>
                    <ul className="text-sm text-gray-600 space-y-1">
                        <li>• All data is encrypted end-to-end by WebRTC (DTLS/SRTP)</li>
                        <li>• Files transfer directly between your devices (peer-to-peer)</li>
                        <li>• No files are uploaded to any server</li>
                        <li>• Connection data (offer/answer) is not sensitive</li>
                    </ul>
                </div>
            </div>
        </div>
    );
};

export default FileTransfer;