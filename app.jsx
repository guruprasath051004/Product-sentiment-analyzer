import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { PieChart, Pie, Cell, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, LineChart, Line } from 'recharts';

// --- FIREBASE IMPORTS ---
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, doc, setDoc, onSnapshot, collection, query, limit, orderBy } from 'firebase/firestore';

// --- API CONFIGURATION ---
// IMPORTANT: This URL must match the host/port where your Flask app (app.py) is running.
const API_BASE_URL = 'http://127.0.0.1:5000'; 

// Utility function to sanitize appId for Firestore pathing
const getCleanAppId = (rawAppId) => {
    // This extracts the unique ID portion while removing path separators that confuse Firestore.
    const parts = rawAppId.split('/');
    // Use only the first segment and sanitize special characters
    const cleanId = parts[0].replace(/[^a-zA-Z0-9_-]/g, ''); 
    return cleanId || 'default-app-id';
};

const App = () => {
    const [searchTerm, setSearchTerm] = useState('Echo Dot (5th Gen)');
    const [currentProduct, setCurrentProduct] = useState(null);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState(null);
    const [recentSearches, setRecentSearches] = useState([]);

    // --- FIREBASE/FIRESTORE STATE ---
    const [db, setDb] = useState(null);
    const [auth, setAuth] = useState(null);
    const [userId, setUserId] = useState(null);
    const [isAuthReady, setIsAuthReady] = useState(false);

    // Get unique ID for Firestore
    const rawAppId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
    const cleanAppId = getCleanAppId(rawAppId);

    // 1. Firebase Initialization and Authentication
    useEffect(() => {
        try {
            // For local running, replace this with your actual Firebase config object:
            const firebaseConfig = JSON.parse(typeof __firebase_config !== 'undefined' ? __firebase_config : '{}');

            if (Object.keys(firebaseConfig).length === 0 && typeof __firebase_config === 'undefined') {
                console.error("Firebase config is missing or invalid. Please provide the config.");
                return;
            }

            const app = initializeApp(firebaseConfig);
            const firestore = getFirestore(app);
            const firebaseAuth = getAuth(app);

            setDb(firestore);
            setAuth(firebaseAuth);

            // Auth State Listener
            const unsubscribe = onAuthStateChanged(firebaseAuth, async (user) => {
                if (user) {
                    setUserId(user.uid);
                } else {
                    // Sign in anonymously if no token is provided
                    try {
                        const token = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;
                        if (token) {
                            await signInWithCustomToken(firebaseAuth, token);
                        } else {
                            await signInAnonymously(firebaseAuth);
                        }
                    } catch (e) {
                        console.error("Firebase Sign-in Failed:", e);
                    }
                }
                setIsAuthReady(true);
            });

            return () => unsubscribe();
        } catch (e) {
            console.error("Error initializing Firebase:", e);
        }
    }, []);

    // 2. Search History Listener (onSnapshot)
    useEffect(() => {
        if (!isAuthReady || !userId || !db) return;

        // Use the cleaned App ID for the Firestore path
        const collectionPath = `/artifacts/${cleanAppId}/users/${userId}/searches`;
        const searchesRef = collection(db, collectionPath);
        
        // Query for the 5 most recent searches
        const q = query(searchesRef, orderBy("timestamp", "desc"), limit(5));

        const unsubscribe = onSnapshot(q, (snapshot) => {
            const searches = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data()
            }));
            setRecentSearches(searches);
        }, (err) => {
            console.error("Error listening to search history:", err);
            // Non-critical error, app can continue
        });

        return () => unsubscribe();
    }, [isAuthReady, userId, db, cleanAppId]);


    // Function to save the successful search term to Firestore
    const saveSearchToHistory = useCallback(async (name) => {
        if (!db || !userId) {
            console.warn("Database or User ID not ready for saving history.");
            return;
        }
        
        const safeName = name.trim();
        if (!safeName) return;

        try {
            // Use the cleaned App ID for the Firestore path
            const collectionPath = `/artifacts/${cleanAppId}/users/${userId}/searches`;
            const docRef = doc(collection(db, collectionPath));

            await setDoc(docRef, {
                productName: safeName,
                timestamp: Date.now(),
            });
            
        } catch (e) {
            console.error("Error saving search history:", e);
        }
    }, [db, userId, cleanAppId]);

    // Main data fetching function: Now calls the Flask API
    const handleSearch = useCallback(async (query) => {
        const productQuery = query || searchTerm;
        if (!productQuery.trim()) return;

        setIsLoading(true);
        setError(null);
        setCurrentProduct(null);

        try {
            // Call the Flask API endpoint
            const response = await fetch(`${API_BASE_URL}/api/analyze_product?product=${encodeURIComponent(productQuery)}`);
            
            if (!response.ok) {
                // Try to parse server error message
                const errorBody = await response.json().catch(() => ({ message: response.statusText }));
                throw new Error(`API failed (${response.status}): ${errorBody.message || response.statusText}`);
            }

            const data = await response.json();
            
            // Basic validation check
            if (!data.productName) {
                 throw new Error("Invalid data structure received from API.");
            }

            setCurrentProduct(data);
            
            // Save search to history only on successful fetch
            await saveSearchToHistory(productQuery);

        } catch (err) {
            // Update error message to guide the user on running the backend
            setError(`Failed to connect to backend API. Please ensure the 'app.py' Flask server is running locally at ${API_BASE_URL}. Error: ${err.message}`);
            console.error(err);
        } finally {
            setIsLoading(false);
        }
    }, [searchTerm, saveSearchToHistory]);

    // Initial load/search
    useEffect(() => {
        // NOTE: This initial load is commented out to prevent an immediate error 
        // in the canvas/preview until the user has the Python backend running.
        // handleSearch(searchTerm); 
    }, []); 

    const sentimentData = useMemo(() => {
        if (!currentProduct) return [];
        const counts = currentProduct.sentimentCounts;
        return [
            { name: 'Positive', value: counts.positive, color: '#10B981' }, // Emerald-500
            { name: 'Neutral', value: counts.neutral, color: '#FBBF24' },  // Amber-400
            { name: 'Negative', value: counts.negative, color: '#EF4444' } // Red-500
        ];
    }, [currentProduct]);

    const ReviewCard = ({ review }) => {
        const colorMap = {
            'Positive': 'bg-emerald-100 text-emerald-800 border-emerald-300',
            'Neutral': 'bg-amber-100 text-amber-800 border-amber-300',
            'Negative': 'bg-red-100 text-red-800 border-red-300',
        };
        const iconMap = {
            'Positive': '👍',
            'Neutral': '😐',
            'Negative': '👎',
        };
        const colorClass = colorMap[review.sentiment] || 'bg-gray-100 text-gray-800';

        return (
            <div className={`p-4 rounded-xl border-l-4 shadow-sm ${colorClass} transition duration-300 ease-in-out hover:shadow-lg`}>
                <div className="flex justify-between items-start mb-2">
                    <span className="font-semibold text-lg flex items-center">
                        {iconMap[review.sentiment]} {review.sentiment}
                    </span>
                    <span className="text-sm text-gray-500">{review.date}</span>
                </div>
                <p className="text-gray-700 text-sm italic line-clamp-3">{review.text}</p>
                <div className="mt-2 text-xs font-medium">Rating: {review.rating}/5</div>
            </div>
        );
    };

    const StatusPill = ({ sentiment, count }) => {
        const colorMap = {
            'Positive': 'bg-emerald-500',
            'Neutral': 'bg-amber-400',
            'Negative': 'bg-red-500',
        };
        return (
            <div className={`${colorMap[sentiment]} text-white p-3 rounded-xl shadow-lg flex-1 min-w-[150px] text-center`}>
                <div className="text-sm opacity-80">{sentiment} Reviews</div>
                <div className="text-3xl font-bold">{count.toLocaleString()}</div>
            </div>
        );
    };

    return (
        <div className="min-h-screen bg-gray-50 font-sans p-4 sm:p-8">
            <header className="mb-8 p-6 bg-white rounded-2xl shadow-xl">
                <h1 className="text-4xl font-extrabold text-gray-900 mb-2">
                    Product Sentiment Analyzer
                </h1>
                <p className="text-gray-600 mb-6">
                    Real-time insights from e-commerce product reviews.
                </p>
                
                <div className="flex flex-col sm:flex-row gap-4">
                    <input
                        type="text"
                        placeholder="Search for a product (e.g., 'iPhone 15 Pro' or 'Samsung QLED TV')"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                        className="flex-grow p-3 border border-gray-300 rounded-xl focus:ring-indigo-500 focus:border-indigo-500 transition duration-150 shadow-inner"
                        disabled={isLoading}
                    />
                    <button
                        onClick={() => handleSearch()}
                        className="bg-indigo-600 text-white p-3 rounded-xl font-semibold hover:bg-indigo-700 transition duration-200 shadow-md flex items-center justify-center disabled:opacity-50"
                        disabled={isLoading}
                    >
                        {isLoading ? (
                            <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                        ) : 'Analyze Product'}
                    </button>
                </div>
                
                {/* Search History */}
                {recentSearches.length > 0 && (
                    <div className="mt-4">
                        <span className="text-sm text-gray-500 mr-2">Recent Searches:</span>
                        {recentSearches.map((search, index) => (
                            <span 
                                key={search.id} 
                                onClick={() => { setSearchTerm(search.productName); handleSearch(search.productName); }}
                                className="inline-block bg-gray-100 text-gray-700 text-xs px-3 py-1 rounded-full cursor-pointer hover:bg-indigo-100 transition duration-150 mr-2 mb-2"
                            >
                                {search.productName}
                            </span>
                        ))}
                    </div>
                )}
            </header>

            {error && (
                <div className="bg-red-100 text-red-800 p-4 rounded-xl mb-6 shadow-md border-l-4 border-red-500">
                    <p className="font-medium">{error}</p>
                    <p className="text-sm mt-1">
                        Current API target: <code className="font-mono text-xs">{API_BASE_URL}/api/analyze_product</code>
                    </p>
                </div>
            )}

            {currentProduct && !isLoading && (
                <main>
                    <h2 className="text-3xl font-bold text-gray-800 mb-6 border-b pb-2">
                        Insights for: <span className="text-indigo-600">{currentProduct.productName}</span>
                    </h2>

                    {/* Key Metrics */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
                        <div className="bg-white p-5 rounded-2xl shadow-md border-l-4 border-indigo-500">
                            <p className="text-sm text-gray-500">Total Reviews Analyzed</p>
                            <p className="text-4xl font-extrabold text-gray-900 mt-1">{currentProduct.totalReviews.toLocaleString()}</p>
                        </div>
                        <div className="bg-white p-5 rounded-2xl shadow-md border-l-4 border-yellow-500">
                            <p className="text-sm text-gray-500">Average Rating</p>
                            <p className="text-4xl font-extrabold text-gray-900 mt-1">{currentProduct.averageRating} / 5.0</p>
                        </div>
                        <StatusPill sentiment="Positive" count={currentProduct.sentimentCounts.positive} />
                        <StatusPill sentiment="Negative" count={currentProduct.sentimentCounts.negative} />
                    </div>

                    {/* Chart Dashboard */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
                        {/* 1. Sentiment Distribution (Pie Chart) */}
                        <div className="bg-white p-6 rounded-2xl shadow-lg lg:col-span-1 min-h-[350px]">
                            <h3 className="text-xl font-semibold mb-4 text-gray-700">Sentiment Distribution</h3>
                            <ResponsiveContainer width="100%" height={300}>
                                <PieChart>
                                    <Pie
                                        data={sentimentData}
                                        dataKey="value"
                                        nameKey="name"
                                        cx="50%"
                                        cy="50%"
                                        outerRadius={100}
                                        fill="#8884d8"
                                        labelLine={false}
                                        label={({ name, percent }) => `${name}: ${(percent * 100).toFixed(0)}%`}
                                    >
                                        {sentimentData.map((entry, index) => (
                                            <Cell key={`cell-${index}`} fill={entry.color} />
                                        ))}
                                    </Pie>
                                    <Tooltip formatter={(value) => value.toLocaleString() + ' Reviews'} />
                                    <Legend layout="horizontal" verticalAlign="bottom" align="center" />
                                </PieChart>
                            </ResponsiveContainer>
                        </div>

                        {/* 2. Top Word Frequency (Bar Chart) */}
                        <div className="bg-white p-6 rounded-2xl shadow-lg lg:col-span-2 min-h-[350px]">
                            <h3 className="text-xl font-semibold mb-4 text-gray-700">Top Frequently Used Terms</h3>
                            <ResponsiveContainer width="100%" height={300}>
                                <BarChart
                                    data={currentProduct.wordFrequency}
                                    margin={{ top: 5, right: 30, left: 20, bottom: 5 }}
                                >
                                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                                    <XAxis dataKey="word" stroke="#374151" />
                                    <YAxis stroke="#374151" />
                                    <Tooltip />
                                    <Legend />
                                    <Bar dataKey="count" fill="#4F46E5" radius={[10, 10, 0, 0]} name="Mentions" />
                                </BarChart>
                            </ResponsiveContainer>
                        </div>
                    </div>

                    {/* 3. Sentiment Trend Over Time (Line Chart) */}
                    <div className="bg-white p-6 rounded-2xl shadow-lg mb-8">
                        <h3 className="text-xl font-semibold mb-4 text-gray-700">Sentiment Trend Over Time (Last 5 Months)</h3>
                        <ResponsiveContainer width="100%" height={350}>
                            <LineChart
                                data={currentProduct.trendData}
                                margin={{ top: 5, right: 20, left: 10, bottom: 5 }}
                            >
                                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                                <XAxis dataKey="month" stroke="#374151" />
                                <YAxis stroke="#374151" />
                                <Tooltip />
                                <Legend />
                                <Line type="monotone" dataKey="positive" stroke="#10B981" strokeWidth={3} dot={{ r: 5 }} activeDot={{ r: 8 }} name="Positive" />
                                <Line type="monotone" dataKey="negative" stroke="#EF4444" strokeWidth={3} dot={{ r: 5 }} activeDot={{ r: 8 }} name="Negative" />
                                <Line type="monotone" dataKey="neutral" stroke="#FBBF24" strokeWidth={3} dot={{ r: 5 }} activeDot={{ r: 8 }} name="Neutral" />
                            </LineChart>
                        </ResponsiveContainer>
                    </div>

                    {/* Individual Reviews */}
                    <div className="mb-8">
                        <h3 className="text-2xl font-bold text-gray-800 mb-4">Sample Reviews</h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {currentProduct.reviews.map(review => (
                                <ReviewCard key={review.id} review={review} />
                            ))}
                        </div>
                    </div>

                    {/* Footer for Persistence Status */}
                    <footer className="mt-8 pt-4 border-t border-gray-200 text-sm text-gray-500 text-center">
                        <p>Dashboard fetches data from **Flask API** (simulated analysis). User Search History is persisted using **Firebase Firestore** (App ID: {cleanAppId}, User ID: {userId || 'Authenticating...'})</p>
                    </footer>
                </main>
            )}

            {/* Initial Loading Screen */}
            {isLoading && (
                 <div className="flex flex-col items-center justify-center h-[50vh] bg-white rounded-2xl shadow-xl p-8">
                    <div className="animate-bounce mb-4 text-indigo-600 text-6xl">
                        🔍
                    </div>
                    <h3 className="text-2xl font-semibold text-gray-700">
                        Analyzing "{searchTerm}"...
                    </h3>
                    <p className="text-gray-500 mt-2">
                        Waiting for response from Flask API at {API_BASE_URL}
                    </p>
                    <p className="mt-4 text-sm text-indigo-500">
                        (Simulating Web Scraping, Sentiment Analysis, and Data Retrieval)
                    </p>
                </div>
            )}
        </div>
    );
};

export default App;