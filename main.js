import './style.css'

// --- Configurations & Constants ---
const GEOCODE_API_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const WEATHER_API_URL = 'https://api.open-meteo.com/v1/forecast';

// --- DOM Elements ---
const form = document.getElementById('location-form');
const input = document.getElementById('location-input');
const searchResultsContainer = document.getElementById('search-results');
const resultsSection = document.getElementById('results-section');
const loadingSpinner = document.getElementById('loading-spinner');
const errorToast = document.getElementById('error-message');
const geolocateBtn = document.getElementById('geolocate-btn');

const displayLocation = document.getElementById('display-location');
const displayTime = document.getElementById('display-time');
const scoreValue = document.getElementById('score-value');
const scoreCirclePath = document.getElementById('score-circle-path');
const scoreVerdict = document.getElementById('score-verdict');
const dateSelector = document.getElementById('date-selector');

const elHighClouds = document.getElementById('metric-high-clouds');
const elLowClouds = document.getElementById('metric-low-clouds');
const elHumidity = document.getElementById('metric-humidity');
const elVisibility = document.getElementById('metric-visibility');


// --- State ---
let debounceTimer;
let currentWeather = null;
let currentLocationName = '';

// --- Event Listeners ---
input.addEventListener('input', (e) => {
    clearTimeout(debounceTimer);
    const query = e.target.value.trim();
    
    if (query.length < 3) {
        searchResultsContainer.classList.add('hidden');
        return;
    }

    debounceTimer = setTimeout(() => {
        searchLocation(query);
    }, 500);
});

form.addEventListener('submit', (e) => {
    e.preventDefault();
    // If they hit enter, we usually want the first result if the menu is open
    // For simplicity, we mostly rely on clicking the dropdown right now.
});

// Close search results if clicking outside
document.addEventListener('click', (e) => {
    if (!form.contains(e.target)) {
        searchResultsContainer.classList.add('hidden');
    }
});

// Geolocate button click
geolocateBtn.addEventListener('click', () => {
    geolocateUser({ silent: false });
});

// Auto-detect on page load (silent — no error if denied)
document.addEventListener('DOMContentLoaded', () => {
    tryAutoGeolocate();
});

// Also fire immediately in case DOMContentLoaded already fired (module scripts)
tryAutoGeolocate();


// --- Core Functions ---

const NOMINATIM_API_URL = 'https://nominatim.openstreetmap.org/reverse';

/** Called on page load — silently try to geolocate. No error shown on failure. */
function tryAutoGeolocate() {
    if (!navigator.geolocation) return;
    // Only run once per load
    if (tryAutoGeolocate._ran) return;
    tryAutoGeolocate._ran = true;

    navigator.geolocation.getCurrentPosition(
        (pos) => geolocateSuccess(pos),
        () => { /* silently ignore on auto-detect */ },
        { timeout: 8000 }
    );
}

/**
 * Invoked by the 📍 button.
 * @param {{ silent: boolean }} options  silent=true suppresses error toasts
 */
function geolocateUser({ silent = false } = {}) {
    if (!navigator.geolocation) {
        if (!silent) showError('Geolocation is not supported by your browser.');
        return;
    }
    geolocateBtn.classList.add('detecting');
    geolocateBtn.disabled = true;

    navigator.geolocation.getCurrentPosition(
        (pos) => geolocateSuccess(pos, { silent }),
        (err) => {
            geolocateBtn.classList.remove('detecting');
            geolocateBtn.disabled = false;
            if (!silent) {
                if (err.code === err.PERMISSION_DENIED) {
                    showError('Location access denied. Please search manually.');
                } else {
                    showError('Could not determine your location. Please search manually.');
                }
            }
        },
        { timeout: 10000 }
    );
}

/**
 * Shared success handler — reverse-geocodes coordinates and fetches weather.
 */
async function geolocateSuccess(pos, { silent = false } = {}) {
    geolocateBtn.classList.remove('detecting');
    geolocateBtn.disabled = false;

    const { latitude, longitude } = pos.coords;

    try {
        const response = await fetch(
            `${NOMINATIM_API_URL}?lat=${latitude}&lon=${longitude}&format=json`,
            { headers: { 'Accept-Language': 'en' } }
        );
        if (!response.ok) throw new Error('Reverse geocode failed');
        const data = await response.json();

        // Build a friendly city name from the response
        const addr = data.address || {};
        const city = addr.city || addr.town || addr.village || addr.county || data.name || 'Your Location';
        const region = addr.state || addr.region || '';
        const country = addr.country_code ? addr.country_code.toUpperCase() : '';
        let locationName = city;
        if (region) locationName += `, ${region}`;
        if (country) locationName += `, ${country}`;

        input.value = locationName;
        searchResultsContainer.classList.add('hidden');

        // Use timezone=auto lets Open-Meteo figure it out from coords
        fetchWeatherData(latitude, longitude, locationName, 'auto');
    } catch (err) {
        console.error('Reverse geocode error:', err);
        if (!silent) showError('Could not determine your city. Please search manually.');
    }
}

async function searchLocation(query) {
    try {
        const response = await fetch(`${GEOCODE_API_URL}?name=${encodeURIComponent(query)}&count=5&language=en&format=json`);
        const data = await response.json();

        if (data.results && data.results.length > 0) {
            renderSearchResults(data.results);
        } else {
            searchResultsContainer.classList.add('hidden');
        }
    } catch (error) {
        console.error("Error fetching location data:", error);
    }
}

function renderSearchResults(results) {
    searchResultsContainer.innerHTML = '';
    results.forEach(result => {
        const div = document.createElement('div');
        div.className = 'search-item';
        
        let locationName = result.name;
        if (result.admin1) locationName += `, ${result.admin1}`;
        if (result.country) locationName += `, ${result.country}`;
        
        div.textContent = locationName;
        div.addEventListener('click', () => {
            input.value = locationName;
            searchResultsContainer.classList.add('hidden');
            fetchWeatherData(result.latitude, result.longitude, locationName, result.timezone || 'auto');
        });
        
        searchResultsContainer.appendChild(div);
    });
    searchResultsContainer.classList.remove('hidden');
}

async function fetchWeatherData(lat, lon, locationName, timezone) {
    showLoading();
    
    try {
        // We need daily data for sunset time, and hourly data to check conditions AT sunset
        const params = new URLSearchParams({
            latitude: lat,
            longitude: lon,
            hourly: 'cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,relative_humidity_2m',
            daily: 'sunset',
            timezone: timezone || 'auto',
            forecast_days: 7 // fetch full week to allow future day selection
        });

        const response = await fetch(`${WEATHER_API_URL}?${params.toString()}`);
        if (!response.ok) throw new Error("Failed to fetch weather data");
        
        const data = await response.json();
        currentWeather = data;
        currentLocationName = locationName;
        renderDateSelector(data);
        processSunsetData();

    } catch (error) {
        showError("Could not fetch weather data. Please try again.");
        console.error(error);
    }
}

function renderDateSelector(weatherData) {
    if (!dateSelector) return;
    dateSelector.innerHTML = '';
    const { daily } = weatherData;
    
    const now = new Date();
    let nextSunsetIndex = 0;
    for (let i = 0; i < daily.sunset.length; i++) {
        if (new Date(daily.sunset[i]) > now) {
            nextSunsetIndex = i;
            break;
        }
    }

    daily.sunset.forEach((sunsetStr, index) => {
        const dateObj = new Date(sunsetStr);
        const btn = document.createElement('button');
        btn.className = 'date-btn';
        if (index === nextSunsetIndex) {
            btn.classList.add('active');
        }
        
        const today = new Date();
        const tomorrow = new Date();
        tomorrow.setDate(today.getDate() + 1);
        
        if (dateObj.toDateString() === today.toDateString()) {
            btn.textContent = 'Today';
        } else if (dateObj.toDateString() === tomorrow.toDateString()) {
            btn.textContent = 'Tomorrow';
        } else {
            btn.textContent = dateObj.toLocaleDateString(undefined, { weekday: 'short' });
        }
        
        btn.addEventListener('click', () => {
            document.querySelectorAll('.date-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            processSunsetData(index);
        });
        
        dateSelector.appendChild(btn);
    });
}

function processSunsetData(forceDayIndex = null) {
    if (!currentWeather) return;
    const { daily, hourly } = currentWeather;
    const locationName = currentLocationName;
    
    // 1. Find the Target Sunset
    const now = new Date();
    let sunsetTimeStr;
    let sunsetIndex = 0; // index in daily array
    
    if (forceDayIndex !== null) {
        sunsetIndex = forceDayIndex;
        sunsetTimeStr = daily.sunset[sunsetIndex];
    } else {
        for (let i = 0; i < daily.sunset.length; i++) {
            const sTime = new Date(daily.sunset[i]);
            if (sTime > now) {
                sunsetTimeStr = daily.sunset[i];
                sunsetIndex = i;
                break;
            }
        }
    }

    if (!sunsetTimeStr) {
        showError("Could not calculate next sunset time.");
        return;
    }

    const sunsetDate = new Date(sunsetTimeStr);

    // 2. Find the closest hourly forecast to the sunset time
    let closestHourIndex = 0;
    let minDiff = Infinity;
    
    for (let i = 0; i < hourly.time.length; i++) {
        const hourDate = new Date(hourly.time[i]);
        const diff = Math.abs(hourDate - sunsetDate);
        if (diff < minDiff) {
            minDiff = diff;
            closestHourIndex = i;
        }
    }

    // 3. Extract conditions at sunset
    const conditions = {
        lowCloud: hourly.cloud_cover_low[closestHourIndex],
        midCloud: hourly.cloud_cover_mid[closestHourIndex],
        highCloud: hourly.cloud_cover_high[closestHourIndex],
        visibility: hourly.visibility[closestHourIndex] / 1000, // convert m to km
        humidity: hourly.relative_humidity_2m[closestHourIndex]
    };

    // 4. Calculate Score
    const scoreData = calculateSunsetScore(conditions);
    
    // 5. Update UI
    updateUI(locationName, sunsetDate, conditions, scoreData);
}

function calculateSunsetScore(cond) {
    let score = 50; // Base score
    
    // Combine mid and high clouds for the "canvas"
    const targetClouds = (cond.midCloud + cond.highCloud) / 2;
    
    // 1. Target Cloud Factor (The Canvas)
    // Sweet spot is 30% - 70%
    if (targetClouds >= 30 && targetClouds <= 70) {
        score += 30; // Perfect canvas
    } else if (targetClouds > 70 && targetClouds < 90) {
        score += 10; // Getting a bit thick, but still okay
    } else if (targetClouds >= 90) {
        score -= 30; // Too overcast
    } else if (targetClouds > 10 && targetClouds < 30) {
        score += 10; // Few clouds, nice gradient
    } else {
        score -= 20; // Too clear
    }

    // 2. Low Cloud Factor (The Blocker)
    // We want this as low as possible
    if (cond.lowCloud > 60) {
        score -= 40; // Blocked horizon
    } else if (cond.lowCloud > 30) {
        score -= 15;
    } else if (cond.lowCloud < 10) {
        score += 10; // Clear horizon
    }

    // 3. Visibility Factor
    // > 10km is good
    if (cond.visibility > 15) {
        score += 10;
    } else if (cond.visibility < 5) {
        score -= 20; // Hazy/foggy
    }

    // 4. Humidity Factor
    // Lower is generally better for crisp colors
    if (cond.humidity < 40) {
        score += 5;
    } else if (cond.humidity > 80) {
        score -= 10;
    }

    // Cap at 0-100
    score = Math.max(0, Math.min(100, Math.round(score)));

    // Determine Verdict and Colors
    let verdict = "";
    let color = "";
    let themeClass = "";

    if (score >= 80) {
        verdict = "Stunning Preview";
        color = "#ff416c"; // Vivid pink
        themeClass = "theme-vivid";
    } else if (score >= 60) {
        verdict = "Good Potential";
        color = "#ffb88c"; // Nice orange
        themeClass = "theme-default";
    } else if (score >= 40) {
        verdict = "Fair / Average";
        color = "#fbd786"; // Pale yellow
        themeClass = "theme-default";
    } else {
        verdict = "Poor Conditions";
        color = "#4facfe"; // Dull blue
        themeClass = "theme-poor";
    }

    return { score, verdict, color, themeClass };
}

// --- UI Updates ---

function updateUI(locationName, sunsetDate, cond, scoreData) {
    hideLoading();
    
    // Update Text
    displayLocation.textContent = locationName;
    
    // Format Time (e.g., 7:45 PM)
    const timeOptions = { hour: 'numeric', minute: '2-digit', hour12: true };
    displayTime.textContent = `Sunset at ${sunsetDate.toLocaleTimeString(undefined, timeOptions)}`;

    // Animate Score
    animateValue(scoreValue, 0, scoreData.score, 1500);
    scoreVerdict.textContent = scoreData.verdict;
    scoreVerdict.style.color = scoreData.color;

    // Update Circle SVGs
    // Circumference is ~100 based on viewBox and radius
    scoreCirclePath.style.strokeDasharray = `${scoreData.score}, 100`;
    scoreCirclePath.style.stroke = scoreData.color;

    // Update Metrics
    const midHighCloudAvg = Math.round((cond.midCloud + cond.highCloud) / 2);
    elHighClouds.textContent = `${midHighCloudAvg}%`;
    elLowClouds.textContent = `${Math.round(cond.lowCloud)}%`;
    elHumidity.textContent = `${Math.round(cond.humidity)}%`;
    elVisibility.textContent = `${Math.round(cond.visibility)} km`;

    // Apply Theme
    document.body.className = scoreData.themeClass || '';

    // Show Results
    resultsSection.classList.remove('hidden');
}

function showLoading() {
    errorToast.classList.add('hidden');
    resultsSection.classList.add('hidden');
    loadingSpinner.classList.remove('hidden');
}

function hideLoading() {
    loadingSpinner.classList.add('hidden');
}

function showError(msg) {
    hideLoading();
    errorToast.textContent = msg;
    errorToast.classList.remove('hidden');
}

// Number animation utility
function animateValue(obj, start, end, duration) {
    let startTimestamp = null;
    const step = (timestamp) => {
        if (!startTimestamp) startTimestamp = timestamp;
        const progress = Math.min((timestamp - startTimestamp) / duration, 1);
        
        // Easing function (easeOutQuart)
        const easeProgress = 1 - Math.pow(1 - progress, 4);
        
        obj.innerHTML = Math.floor(easeProgress * (end - start) + start);
        if (progress < 1) {
            window.requestAnimationFrame(step);
        }
    };
    window.requestAnimationFrame(step);
}
