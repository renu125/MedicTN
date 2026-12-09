/*
  SEVILI front-end script

  Contents
   1. DOM helpers
   2. API helper
   3. Constants and shared state
   4. Chat assistant
   5. Hospital results
   6. Specialty and nearby finders
   7. Sign-in and sign-out
   8. Specialty guide
   9. Scroll reveal animation
  10. Mobile menu
*/

/* ==========================================================================
   1. DOM helpers
   ========================================================================== */

const $ = (selector) => document.querySelector(selector);

// Create an element with an optional class name and text.
const h = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
};

// Create a link that opens in a new tab.
const link = (text, href, className) => {
  const a = h('a', className, text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
};

const note = (text) => h('div', 'note', text);

/* ==========================================================================
   2. API helper
   ========================================================================== */

const post = async (url, body) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));

  if (response.status === 401 && /sign in first/i.test(data.error || '')) {
    location.replace('/login.html');
  }
  if (!response.ok) {
    throw new Error(data.error || 'Something went wrong. Please try again.');
  }
  return data;
};

/* ==========================================================================
   3. Constants and shared state
   ========================================================================== */

const CITIES = [
  'Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Vellore',
  'Salem', 'Erode', 'Thanjavur', 'Tirunelveli',
];

const SPECIALTIES = [
  'cardiology', 'neurology', 'orthopaedics', 'paediatrics',
  'maternity', 'ophthalmology', 'nephrology', 'gastroenterology',
  'liver care', 'oncology', 'transplant', 'trauma',
];

// Matched to specialist_guide.json by position, so keep the same order.
// Each entry is a local path, a full image URL or an Unsplash photo ID.
const SPECIALTY_IMAGES = [
  'https://images.pexels.com/photos/5215016/pexels-photo-5215016.jpeg?auto=compress&cs=tinysrgb&w=960', // cardiology
  'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSWw0q7XPa5UPSW1K8Oac224wHoo5BJQZK7P1EAHD1Dyw&s=10', // neurology
  'https://images.pexels.com/photos/6129049/pexels-photo-6129049.jpeg?auto=compress&cs=tinysrgb&w=960', // orthopaedics
  'https://images.pexels.com/photos/5998457/pexels-photo-5998457.jpeg?auto=compress&cs=tinysrgb&w=960', // paediatrics
  'https://commons.wikimedia.org/wiki/Special:FilePath/US_Navy_080917-N-4515N-312_Lt._Candace_D%27_Aurora_listens_for_the_heartbeat_of_a_village_woman%27s_unborn_child.jpg?width=960', // maternity
  'https://images.pexels.com/photos/6749697/pexels-photo-6749697.jpeg?auto=compress&cs=tinysrgb&w=960', // ophthalmology
  'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTw-3Ww8REA-Bpx7UR5KzQzdLh0xb5FM_KnP-LTxLb8Qw&s=10', // nephrology
  'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQ_RG5EcrUqLRHIwp42ENx3xTcPOefHqXjMi0Mv2h3bfA&s=10', // gastroenterology
  'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcQF51MA2VSDlKC2HwOnFXdX96iQ11UEb9WzyqiNkjM5Ow&s=10', // liver care
  'https://images.pexels.com/photos/6129655/pexels-photo-6129655.jpeg?auto=compress&cs=tinysrgb&w=960', // oncology
  'https://unsplash.com/photos/ktq9UZsJzb0/download?force=true&w=960', // transplant
  'https://commons.wikimedia.org/wiki/Special:FilePath/US_Navy_081009-N-6410J-025_Lt._Emily_Wells_and_Hospital_Corpsman_3rd_Class_Kirsty_Gerlach_treat_a_wounded_patient.jpg?width=960', // trauma
];

// Shown when a specialty image is missing or fails to load.
const FALLBACK_IMAGE = 'photo-1576091160550-2173dba999ef';

const imageUrl = (source) => (source.startsWith('photo-')
  ? 'https://images.unsplash.com/' + source + '?auto=format&fit=crop&w=900&q=85'
  : source);

const chat = $('#chat');
const specialtyState = { shown: [] };
const nearbyState = { shown: [] };
let position = null;
let user = null;

SPECIALTIES.forEach((s) => {
  $('#spec').append(new Option(s[0].toUpperCase() + s.slice(1), s));
});
CITIES.forEach((city) => $('#specCity').append(new Option(city, city)));

/* ==========================================================================
   4. Chat assistant
   ========================================================================== */

const scrollChatToEnd = () => {
  chat.scrollTop = chat.scrollHeight;
};

// Add a message and return the element that holds its text.
function say(role, text) {
  document.body.classList.add('chatting');

  const message = h('div', 'msg ' + role);
  let content = message;

  if (role === 'bot') {
    content = h('div', 'b', text);
    message.append(h('small', 'who', 'SEVILI'), content);
  } else {
    message.textContent = text;
  }

  chat.append(message);
  scrollChatToEnd();
  return content;
}

function sourceChips(sources) {
  const wrapper = h('div', 'src');
  sources.forEach((source) => {
    const label = source.city ? source.name + ' — ' + source.city : source.name;
    wrapper.append(source.url ? link(label, source.url, 'chip') : h('span', 'chip', label));
  });
  return wrapper;
}

async function ask(question) {
  say('user', question);
  const reply = say('bot', 'SEVILI is thinking…');

  try {
    const data = await post('/api/chat', { question });
    reply.textContent = data.answer;
    if (data.sources && data.sources.length) {
      reply.append(sourceChips(data.sources));
    }
  } catch (error) {
    reply.textContent = error.message;
  }
  scrollChatToEnd();
}

$('#form').onsubmit = (event) => {
  event.preventDefault();
  const question = $('#q').value.trim();
  if (question) {
    $('#q').value = '';
    ask(question);
  }
};

document.querySelectorAll('[data-q]').forEach((button) => {
  button.onclick = () => ask(button.dataset.q);
});

$('#newChat').onclick = () => {
  chat.replaceChildren();
  document.body.classList.remove('chatting');
  scrollTo(0, 0);
};

/* ==========================================================================
   5. Hospital results
   ========================================================================== */

function hospitalCard(hospital) {
  const card = h('div', 'hc');
  card.append(
    h('b', '', hospital.name),
    h('div', 'sub', [hospital.city, hospital.type].filter(Boolean).join(' · ')),
  );

  if (hospital.distance_km != null) {
    card.append(h('div', 'dist', hospital.distance_km + ' km away (straight line)'));
  }
  if (hospital.address) {
    card.append(h('div', '', hospital.address));
  }
  card.append(h('div', '', hospital.phone ? 'Phone: ' + hospital.phone : 'Phone: confirm with the hospital'));

  const links = h('div', 'links');
  if (hospital.website) {
    links.append(link('Website', hospital.website));
  }
  if (hospital.lat != null && hospital.lng != null) {
    links.append(link(
      'Directions',
      'https://www.google.com/maps/dir/?api=1&destination=' + hospital.lat + ',' + hospital.lng,
    ));
  }
  card.append(links);
  return card;
}

/*
  Fetch hospitals and show them.
  reset = true starts a new search; false adds the next batch.
*/
async function loadHospitals(output, state, reset, request, emptyText, heading) {
  const endText = 'That is all the matching hospitals in this directory.';

  if (reset) {
    state.shown = [];
    output.replaceChildren();
    if (heading) output.append(note(heading));
  }

  const oldButton = output.querySelector('.more');
  if (oldButton) oldButton.remove();

  const loading = note('Loading…');
  output.append(loading);

  try {
    const data = await request(state.shown);
    loading.remove();

    if (!data.hospitals.length) {
      output.append(note(reset ? emptyText : endText));
      return;
    }
    if (reset && data.nearest_km > 50) {
      output.append(note('The nearest hospital in this directory is ' + data.nearest_km + ' km away.'));
    }

    data.hospitals.forEach((hospital) => output.append(hospitalCard(hospital)));
    state.shown = data.shown_ids;

    if (data.has_more) {
      const more = h('button', 'btn more', 'Show 3 more');
      more.onclick = () => loadHospitals(output, state, false, request, emptyText);
      output.append(more);
    } else {
      output.append(note(endText));
    }
  } catch (error) {
    loading.textContent = error.message;
  }
}

/* ==========================================================================
   6. Specialty and nearby finders
   ========================================================================== */

$('#specBtn').onclick = () => {
  const specialty = $('#spec').value;
  loadHospitals(
    $('#specOut'),
    specialtyState,
    true,
    (shownIds) => post('/api/recommend', {
      specialty,
      city: $('#specCity').value,
      shown_ids: shownIds,
    }),
    'No hospital in this directory lists that specialty for the chosen city.',
    'Hospitals that list ' + specialty + ' (not a quality ranking).',
  );
};

const findNearby = () => loadHospitals(
  $('#nearOut'),
  nearbyState,
  true,
  (shownIds) => post('/api/nearby', {
    lat: position.latitude,
    lng: position.longitude,
    type: $('#nearType').value,
    shown_ids: shownIds,
  }),
  'No hospitals with a known location were found.',
  'Straight-line distances from your location. In an emergency, call 108.',
);

$('#nearBtn').onclick = () => {
  const output = $('#nearOut');
  const showNote = (text) => output.replaceChildren(note(text));

  if (!navigator.geolocation) {
    showNote('Your browser does not support location.');
    return;
  }

  showNote('Asking for your location…');
  navigator.geolocation.getCurrentPosition(
    (result) => {
      position = result.coords;
      findNearby();
    },
    (error) => showNote(error.code === 1
      ? 'Location is blocked. Allow it in your browser, or use the specialty finder with a city.'
      : 'Could not get your location. Try again.'),
    { timeout: 10000, maximumAge: 300000 },
  );
};

/* ==========================================================================
   7. Sign-in and sign-out (sign-in itself happens on login.html)
   ========================================================================== */

function showUser() {
  $('#who').textContent = user ? 'Hi, ' + user : '';
}

function welcome() {
  document.body.classList.add('chatting');
  if (!chat.children.length) {
    say('bot', 'Hi ' + user + "! I'm SEVILI. How can I help you with hospitals, schemes or helplines in Tamil Nadu?");
  }
}

fetch('/api/user')
  .then((response) => response.json())
  .then((data) => {
    if (!data.accounts) return; // no database on this server: the chat works without sign-in
    if (!data.user) {
      location.replace('/login.html');
      return;
    }
    user = data.user.username;
    showUser();
    welcome();
    $('#authBtn').hidden = false;
  })
  .catch(() => {});

$('#authBtn').onclick = async () => {
  await post('/api/logout', {}).catch(() => {});
  location.href = '/login.html';
};

/* ==========================================================================
   8. Specialty guide (cards and dropdown from specialist_guide.json)
   ========================================================================== */

// Run the specialty finder and scroll to its results.
function findHospitals(specialty) {
  $('#spec').value = specialty;
  $('#specBtn').click();
  $('#finder').scrollIntoView({ behavior: 'smooth' });
}

function specialtyCard(item, index) {
  const card = h('article', 'specialty-card spec-detail');

  const image = h('img', 'specialty-photo');
  image.onerror = () => {
    image.onerror = null; // try the fallback only once
    image.src = imageUrl(FALLBACK_IMAGE);
  };
  image.src = imageUrl(SPECIALTY_IMAGES[index] || FALLBACK_IMAGE);
  image.alt = item.label + ' realistic healthcare photograph';
  image.loading = 'lazy';

  const button = h('button', 'btn btn-outline spec-find', 'Find hospitals ↗');
  button.type = 'button';
  button.onclick = () => findHospitals(item.specialty);

  const body = h('div', '');
  body.append(
    h('span', 'card-kicker', item.concern.toUpperCase()),
    h('h3', '', item.label),
    h('p', 'spec-note', item.note),
    button,
  );

  card.append(image, body);
  return card;
}

function showGuideAnswer(item) {
  const output = $('#guideOut');
  output.replaceChildren();
  if (!item) return;

  const button = h('button', 'btn', 'Find hospitals for ' + item.label.toLowerCase());
  button.onclick = () => findHospitals(item.specialty);

  output.append(
    h('p', '', item.concern + ' concerns are usually handled by: ' + item.label + '.'),
    h('p', 'note', item.note),
    button,
    h('p', 'note', 'Sample content for demonstration. Not medically reviewed.'),
  );
}

fetch('/specialist_guide.json')
  .then((response) => response.json())
  .then((guide) => {
    const cards = $('#specialtyCards');
    guide.forEach((item, index) => cards.append(specialtyCard(item, index)));

    const select = $('#concern');
    select.append(new Option('Choose an area…', ''));
    guide.forEach((item, index) => select.append(new Option(item.concern, index)));
    select.onchange = () => showGuideAnswer(guide[select.value]);
  })
  .catch(() => {
    const section = $('#guide');
    if (section) section.remove();
  });

/* ==========================================================================
   9. Scroll reveal animation
   ========================================================================== */

const revealItems = document.querySelectorAll('.reveal');

if ('IntersectionObserver' in window) {
  const revealObserver = new IntersectionObserver((entries, observer) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -45px 0px' });

  revealItems.forEach((item) => revealObserver.observe(item));
} else {
  revealItems.forEach((item) => item.classList.add('is-visible'));
}

/* ==========================================================================
   10. Mobile menu
   ========================================================================== */

const MOBILE_NAV_STYLES = {
  display: 'flex',
  position: 'absolute',
  top: '68px',
  left: '0',
  right: '0',
  padding: '18px 24px',
  background: '#fff',
  flexDirection: 'column',
  alignItems: 'flex-start',
};

const menuToggle = $('.menu-toggle');

if (menuToggle) {
  menuToggle.addEventListener('click', () => {
    const nav = $('.site-header nav');
    if (!nav) return;

    const opened = nav.classList.toggle('mobile-open');
    Object.entries(MOBILE_NAV_STYLES).forEach(([property, value]) => {
      nav.style[property] = opened ? value : '';
    });
  });
}