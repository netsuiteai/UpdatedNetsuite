function layout(title, body, options = {}, userName = '') {
  const { showLogout = false, background = 'linear-gradient(180deg, #0b0f19, #0a0e18)', fullScreen = false } = options;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<script src="https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"></script>
<style>
:root { --bg:#0b0f19; --panel:#121826; --text:#e5e7eb; --muted:#9ca3af; --accent:#60a5fa; --red:#ef4444; --green:#22c55e;}
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; }
body { font-family: Inter, system-ui, -apple-system, Segoe UI, Roboto, "Helvetica Neue", Arial, "Noto Sans", "Apple Color Emoji", "Segoe UI Emoji"; background:${background}; color:var(--text); }
a { color: var(--accent); text-decoration: none; }
.container { width: 100vw; height: 100vh; margin: 0; padding: 0; }
.card { background: var(--panel); border: 1px solid #ffffffff; border-radius: 16px; box-shadow: 0 10px 25px rgba(0,0,0,.25); padding: 24px; width: 100%; height: 100%; max-width: none; margin: 0; }
.title { text-align: center;font-size: 18px; font-weight: 700; letter-spacing: .2px; margin: 8px 0 16px;color:#004d40 }
.muted { color: var(--muted); }
.row { display: flex; gap: 12px; }
.col { flex: 1; }
.input, .btn, .textarea {
  width: 100%;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid #ffffffff;
  background: #ffffffff;
  color: var(--text);
  min-height: 40px;
}
.input:focus, .textarea:focus { outline: 2px solid #b6c5dbff; }
.btn { cursor: pointer; font-weight: 600; background: #004d40; border-color:#1f2937; }
.btn.primary { background: #004d40  ; border-color: #1e9b86ff; color: #ffffffff; }
.btn.secondary { background: #004d40; }
.btn.danger { background: var(--red); border-color:#ef4444; }
.nav { display:flex; align-items:center; justify-content:space-between; padding:16px 0; border-bottom: 1px solid #1e9b86ff; }
.brand { font-weight:700; letter-spacing:.4px; color: navy; }
  .chat { height: 75vh; overflow-y: auto; overflow-x: hidden; padding: 12px; background: ${background}; border: 1px solid #1e9b86ff; border-radius: 16px; width: 100%; }
.msg { display:flex; gap:12px; margin: 8px 0; }
.bubble { padding: 10px 14px; border-radius: 14px; max-width: 90%; line-height: 1.4; white-space: pre-wrap; }
.user { justify-content: flex-end; }
.user .bubble { background: linear-gradient(135deg, #e0f7fa 0%, #fff9c4 100%); border: 1px solid #22c55e; color: #000; }
.bot .bubble { background: linear-gradient(135deg, #e0f7fa 0%, #fff9c4 100%); border: 1px solid #22c55e; color: #000; }
 
/* ✅ Table Styling Inside Chat */
.bubble table {
  width: 100%;
  border-collapse: collapse;
  margin: 10px auto 0;
  font-size: 14px;
  background: #fff9c4;
  border: 1px solid #3e4042ff;
  color: black;
  overflow-x: auto;
  display: block;
}
.bubble th, .bubble td {
  padding: 8px 12px;
  border: 1px solid #334155;
  text-align: left;
}
.bubble th {
  background: #40746aff;
}
/* ✅ Image Styling Inside Chat */
.bubble img {
  max-width: 100%;
  height: auto;
  border-radius: 8px;
  margin: 10px 0;
}
 
.small { font-size: 12px; color: var(--muted); }
.footer { margin-top: 18px; text-align:center; font-size:12px; color:#6b7280; }
.grid2 { display:grid; grid-template-columns: 1fr 1fr; gap: 12px; }
#message {
  display: block;
  width: 100%;
  height: 40px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid #273043;
  background: #fff;
  color: #000;
}
 
.chat-form {
  margin-top: 12px;
  display: flex;
  gap: 8px;
  border-top: 1px solid #1e9b86ff;
  padding-top: 12px;
}
 
.chat-input {
  flex: 1;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid #273043;
  background: #fff;
  color: #000;
}
 
.chat-btn {
  padding: 10px 16px;
  border-radius: 8px;
  background: #004d40;
  border: none;
  color: #fff;
  font-weight: 600;
  cursor: pointer;
}
 
.faq-btn {
  width: 100%;
  padding: 8px 12px;
  margin-bottom: 8px;
  border-radius: 8px;
  border: 1px solid #1e9b86ff;
  background: #004d40;
  color: #fff;
  cursor: pointer;
  font-size: 14px;
  text-align: left;
}
 
.faq-btn:hover {
  background: #1e9b86ff;
}
 
/* Responsive Design */
@media (max-width: 1200px) {
  .container { padding: 20px; }
  .card { width: 100%; max-width: 100%; padding: 20px; }
  .chat { height: 65vh; max-width: 100%; }
  .bubble { max-width: 85%; }
}
 
@media (max-width: 1024px) {
  .container { padding: 16px; }
  .card { width: 100%; max-width: 100%; padding: 16px; }
  .sidebar { display: none; }
  .chat { height: 60vh; max-width: 100%; }
  .bubble { max-width: 85%; }
  .chat-form { gap: 8px; }
  .chat-input { padding: 10px; }
  .chat-btn { padding: 10px 16px; font-size: 14px; }
}
 
@media (max-width: 768px) {
  .container { padding: 12px; }
  .card { padding: 12px; }
  .title { font-size: 16px; }
  .chat { height: 50vh; padding: 8px; max-width: 100%; }
  .msg { gap: 8px; }
  .bubble { max-width: 80%; padding: 8px 12px; font-size: 14px; }
  .bubble table { font-size: 12px; }
  .bubble th, .bubble td { padding: 6px 8px; }
  .nav { padding: 12px 0; }
  .brand { font-size: 16px; }
  .grid2 { grid-template-columns: 1fr; }
  .chat-form {
    gap: 6px;
    margin-top: 8px;
    flex-direction: column;
  }
  .chat-input {
    padding: 8px;
    font-size: 14px;
    margin-bottom: 4px;
  }
  .chat-btn {
    padding: 8px 12px;
    font-size: 14px;
    width: 100%;
  }
}
 
@media (max-width: 480px) {
  .container { padding: 8px; }
  .card { padding: 8px; border-radius: 12px; }
  .chat { height: 40vh; padding: 6px; max-width: 100%; }
  .bubble { max-width: 75%; padding: 6px 10px; font-size: 13px; }
  .bubble table { font-size: 11px; }
  .bubble th, .bubble td { padding: 4px 6px; }
  .title { font-size: 14px; margin: 6px 0 12px; }
  .small { font-size: 11px; }
  .chat-form {
    gap: 4px;
    margin-top: 6px;
    flex-direction: column;
  }
  .chat-input {
    padding: 6px;
    font-size: 14px;
    margin-bottom: 4px;
  }
  .chat-btn {
    padding: 6px 10px;
    font-size: 13px;
    width: 100%;
  }
}
 
@media (max-width: 360px) {
  .container { padding: 6px; }
  .card { padding: 6px; border-radius: 10px; }
  .chat { height: 35vh; padding: 4px; max-width: 100%; }
  .bubble { max-width: 70%; padding: 4px 8px; font-size: 12px; }
  .bubble table { font-size: 10px; }
  .bubble th, .bubble td { padding: 3px 5px; }
  .title { font-size: 13px; margin: 4px 0 8px; }
  .small { font-size: 10px; }
  .chat-form {
    gap: 3px;
    margin-top: 4px;
    flex-direction: column;
  }
  .chat-input {
    padding: 4px;
    font-size: 13px;
    margin-bottom: 3px;
  }
  .chat-btn {
    padding: 4px 8px;
    font-size: 12px;
    width: 100%;
  }
}
 
/* Hide scrollbar for previous questions */
#previous-questions::-webkit-scrollbar {
  display: none;
}
#previous-questions {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
</head>
<body>
<div class="container" style="display:flex; flex-direction:column; justify-content:center; align-items:center; min-height:100vh;">
${showLogout ? `<div style="position:fixed; bottom:10px; right:10px;">
<button class="btn danger" style="font-size:inherit; font-family:inherit; padding:0 12px;" onclick="logout()">Logout</button>
</div>
<script>
  function logout() {
    if (confirm('Are you sure about the logout?')) {
      window.location.href = '/logout';
    }
  }
</script>` : ''}
<div style="width:100%; ${fullScreen ? 'max-width: none;' : 'max-width:1300px;'} margin: 0 auto; ${fullScreen ? 'height: 100%;' : 'height: 100vh; display: flex; justify-content: center; align-items: center;'}">
${body}
</div>
</div>
</body>
</html>`;
}
 
function signupView(error = '') {
  return layout(
    'Sign up',
    `
<div class="card" style="max-width:400px;margin:0 auto; padding:16px; height:auto; background: #ffffffff; color: #e0e7ff;">
<img src="/kenaiLogo.png" alt="Kenai Logo" style="display: block; margin: 0 auto 16px; max-width: 100px;" />
<div class="title">Create your account</div>
${error ? `<div class="small" style="color:var(--red);">${error}</div>` : ''}
<form method="POST" action="/signup">
<div style="display:grid; gap:12px;">
<input class="input" style="background:#fff; color:#1e3a8a; border: 1px solid grey;" type="text" name="name" placeholder="Full name" required />
<input class="input" style="background:#fff; color:#1e3a8a; border: 1px solid grey;" type="email" name="email" placeholder="Email" required />
<input class="input" style="background:#fff; color:#1e3a8a; border: 1px solid grey;" type="password" name="password" placeholder="Password" minlength="6" required />
<button class="btn primary" type="submit">Sign up</button>
</div>
</form>
<div class="small" style="margin-top:10px;">Already have an account? <a href="/signin">Sign in</a></div>
</div>
`,
    { background: 'linear-gradient(135deg, #e0f7fa 0%, #fff9c4 100%);' },
    ''
  );
}
 
function signinView(error = '') {
  return layout(
    'Sign in',
    `
<div class="card" style="max-width:400px;margin:0 auto; padding:16px; height:auto; background: #ffffffff; color: #e0e7ff;">
<img src="/kenaiLogo.png" alt="Kenai Logo" style="display: block; margin: 0 auto 16px; max-width: 100px;" />
<div class="title">Welcome back</div>
${error ? `<div class="small" style="color:var(--red);">${error}</div>` : ''}
<form method="POST" action="/signin">
<div style="display:grid; gap:12px;">
<input class="input" style="background:#fff; color:#1e3a8a; border: 1px solid grey;" type="email" name="email" placeholder="Email" required />
<input class="input" style="background:#fff; color:#1e3a8a; border: 1px solid grey;" type="password" name="password" placeholder="Password" required />
<button class="btn primary" type="submit">Sign in</button>
</div>
</form>
<div class="small" style="margin-top:10px;">New here? <a href="/signup">Create an account</a></div>
</div>
`,
    { background: 'linear-gradient(135deg, #e0f7fa 0%, #fff9c4 100%);' }
  );
}
 
 
 
function chatView(userName, userEmail = '') {
  return layout(
    'Chat',
    `
<div class="card" style="display: flex; gap: 20px; width: 100%; height: 100%; margin: 0;">
  <!-- Left Sidebar for Previous Questions -->
  <div class="sidebar" style="flex: 0 0 250px; max-height: 100%; background: var(--panel); border-radius: 16px; padding: 16px; border: 1px solid #ffffffff; display: flex; flex-direction: column;">
    <div style="display: flex; align-items: center; justify-content: space-between; margin: 0 0 12px;">
      <h3 style="margin: 0; color: var(--text); font-size: 16px;">Previous Questions</h3>
      <button onclick="startNewChat()" style="background: none; border: none; cursor: pointer; padding: 4px;" title="Start New Chat">
        <img src="/new chat.png" alt="New Chat" style="width: 20px; height: 20px;" />
      </button>
    </div>
    <ul id="previous-questions" style="list-style: none; padding: 0; margin: 0; flex: 1; overflow-y: auto; max-height: 100%;"></ul>
 
  </div>
  <!-- Main Chat Area -->
<div style="flex: 1 1 0; min-width: 0; max-width: 100%; position: relative;">
    <div class="profile" style="position: absolute; top: 0; right: 0; display: flex; align-items: center; z-index: 10;">
      <div class="avatar" style="width: 40px; height: 40px; border-radius: 50%; background: #004d40; color: white; display: flex; align-items: center; justify-content: center; font-weight: bold; margin-right: 12px; font-size: 18px;">${userName.charAt(0).toUpperCase()}</div>
      <div style="display: flex; flex-direction: column;">
        <span style="font-size: 18px; font-weight: 600; color: var(--text);">${userName}</span>
        ${userEmail ? `<span style="font-size: 14px; color: var(--muted);">${userEmail}</span>` : ''}
      </div>
      <button onclick="logout()" style="background: none; border: none; color: var(--text); cursor: pointer; display: flex; align-items: center; margin-left: 12px;">
        <img src="/logout.png" alt="Logout" style="width: 16px; height: 16px; margin-right: 8px;">
      </button>
    </div>
    <img id="chatbot-logo" src="/kenaiLogo.png" alt="Kenai Logo" style="display: block; margin: 0 auto 16px; max-width: 150px;" />
    <div id="chat" class="chat"></div>
    <form id="chat-form" class="chat-form">
      <input id="message" class="chat-input" type="text" placeholder="Type your message..." />
      <button id="mic-btn" type="button" class="chat-btn" style="background: #ff5722; border-color: #ff5722;">🎤</button>
      <button type="submit" class="chat-btn">Send</button>
    </form>
  </div>
</div>
<script>
const chat = document.getElementById('chat');
const form = document.getElementById('chat-form');
const input = document.getElementById('message');
const micBtn = document.getElementById('mic-btn');
let previousQuestions = [];
 
// Function to start a new chat
function startNewChat() {
  // Clear chat messages
  const chat = document.getElementById('chat');
  chat.innerHTML = '';
 
  // Optionally, send a welcome message or reset the chat
  // addMsg('bot', 'New chat started. How can I help you today?');
}
 
// Logout function
function logout() {
  if (confirm('Are you sure about the logout?')) {
    localStorage.removeItem('previousQuestions');
    window.location.href = '/logout';
  }
}
 

 
// Load chat history on page load
async function loadChatHistory() {
  const cached = localStorage.getItem('previousQuestions');
  if (cached) {
    previousQuestions = JSON.parse(cached);
    updatePreviousQuestions(previousQuestions);
  } else {
    try {
      const res = await fetch('/api/chat/history', {
        method: 'GET',
        credentials: 'include'
      });
      const data = await res.json();
      let userMessages = [];
      if (data.messages && data.messages.length > 0) {
        data.messages.forEach(msg => {
          addMsg(msg.role, msg.content);
          if (msg.role === 'user') {
            userMessages.push(msg.content);
          }
        });
      }
      // Update previous questions list
      previousQuestions = userMessages.map(question => ({
        question,
        timestamp: new Date().toLocaleString()
      })).reverse(); // Reverse to show newest at top
      localStorage.setItem('previousQuestions', JSON.stringify(previousQuestions));
      updatePreviousQuestions(previousQuestions);
    } catch (err) {
      console.error('Error loading chat history:', err);
    }
  }
}
 
// Load history when page loads
window.addEventListener('DOMContentLoaded', loadChatHistory);
 
// Function to update the previous questions list
function updatePreviousQuestions(questions) {
  const list = document.getElementById('previous-questions');
  if (list) {
    list.innerHTML = '';
    questions.forEach((item, index) => {
      const li = document.createElement('li');
      const questionDiv = document.createElement('div');
      const timestampDiv = document.createElement('div');
      timestampDiv.style.fontSize = '12px';
      timestampDiv.style.color = 'var(--muted)';
      timestampDiv.textContent = item.timestamp;
 
      const isLong = item.question.length > 30;
      const displayText = isLong ? item.question.substring(0, 30) + '...' : item.question;
      const textSpan = document.createElement('span');
      textSpan.textContent = displayText;
      questionDiv.appendChild(textSpan);
 
      if (isLong) {
        questionDiv.dataset.expanded = 'false';
        const toggleLink = document.createElement('a');
        toggleLink.href = '#';
        toggleLink.textContent = ' view more';
        toggleLink.style.color = 'var(--accent)';
        toggleLink.style.fontSize = '12px';
        toggleLink.style.textDecoration = 'none';
        toggleLink.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const isExpanded = questionDiv.dataset.expanded === 'true';
          if (isExpanded) {
            textSpan.textContent = item.question.substring(0, 30) + '...';
            textSpan.style.display = 'inline';
            textSpan.style.width = 'auto';
            toggleLink.textContent = ' view more';
            questionDiv.dataset.expanded = 'false';
          } else {
            textSpan.textContent = item.question;
            textSpan.style.display = 'block';
            textSpan.style.width = '200px';
            textSpan.style.wordWrap = 'break-word';
            toggleLink.textContent = ' view less';
            questionDiv.dataset.expanded = 'true';
          }
        });
        questionDiv.appendChild(toggleLink);
      }
 
      li.appendChild(questionDiv);
      li.appendChild(timestampDiv);
 
      // Add three dots menu button
      const menuBtn = document.createElement('button');
      menuBtn.textContent = '⋮';
      menuBtn.style.fontSize = '16px';
      menuBtn.style.padding = '2px 4px';
      menuBtn.style.background = 'transparent';
      menuBtn.style.color = '#fff';
      menuBtn.style.border = 'none';
      menuBtn.style.cursor = 'pointer';
      menuBtn.style.width = '20px';
      menuBtn.style.height = '20px';
      menuBtn.style.display = 'flex';
      menuBtn.style.alignItems = 'center';
      menuBtn.style.justifyContent = 'center';
      menuBtn.style.position = 'absolute';
      menuBtn.style.bottom = '4px';
      menuBtn.style.right = '4px';
 
      // Create popup menu
      const popupMenu = document.createElement('div');
      popupMenu.className = 'popup-menu';
      popupMenu.style.position = 'fixed';
      popupMenu.style.top = 'auto';
      popupMenu.style.left = 'auto';
      popupMenu.style.bottom = 'auto';
      popupMenu.style.right = 'auto';
      popupMenu.style.background = 'var(--panel)';
      popupMenu.style.border = '1px solid #1e9b86ff';
      popupMenu.style.borderRadius = '8px';
      popupMenu.style.padding = '4px 0';
      popupMenu.style.display = 'none';
      popupMenu.style.zIndex = '10';
      popupMenu.style.minWidth = '80px';
 
      // Edit option
      const editOption = document.createElement('div');
      editOption.innerHTML = '<img src="/edit.png" alt="Edit" style="width: 16px; height: 16px; margin-right: 8px; vertical-align: middle;"> Edit';
      editOption.style.padding = '8px 12px';
      editOption.style.cursor = 'pointer';
      editOption.style.color = 'var(--text)';
      editOption.style.fontSize = '14px';
      editOption.style.display = 'flex';
      editOption.style.alignItems = 'center';
      editOption.addEventListener('click', (e) => {
        e.stopPropagation();
        popupMenu.style.display = 'none';
        console.log('Edit button clicked for question:', item.question);
        const newQuestion = prompt('Edit question:', item.question);
        if (newQuestion !== null) {
          const trimmedNew = newQuestion.trim();
          if (trimmedNew === item.question) {
            // No change, ask if want to send
            const sendAnyway = confirm('There is no edit. Do you want to send or not?');
            if (sendAnyway) {
              sendMessage(trimmedNew);
            }
          } else {
            // Changed, send the message
            item.question = trimmedNew;
            localStorage.setItem('previousQuestions', JSON.stringify(previousQuestions));
            updatePreviousQuestions(previousQuestions);
            sendMessage(trimmedNew);
          }
        }
      });
      editOption.addEventListener('mouseenter', () => {
        editOption.style.background = 'var(--bg)';
      });
      editOption.addEventListener('mouseleave', () => {
        editOption.style.background = 'transparent';
      });
 
      // Delete option
      const deleteOption = document.createElement('div');
      deleteOption.innerHTML = '<img src="/delete.png" alt="Delete" style="width: 16px; height: 16px; margin-right: 8px; vertical-align: middle;"> Delete';
      deleteOption.style.padding = '8px 12px';
      deleteOption.style.cursor = 'pointer';
      deleteOption.style.color = 'var(--text)';
      deleteOption.style.fontSize = '14px';
      deleteOption.style.display = 'flex';
      deleteOption.style.alignItems = 'center';
      deleteOption.addEventListener('click', (e) => {
        e.stopPropagation();
        popupMenu.style.display = 'none';
        if (confirm('Are you sure you want to delete this question?')) {
          previousQuestions.splice(index, 1);
          localStorage.setItem('previousQuestions', JSON.stringify(previousQuestions));
          updatePreviousQuestions(previousQuestions);
        }
      });
      deleteOption.addEventListener('mouseenter', () => {
        deleteOption.style.background = 'var(--bg)';
      });
      deleteOption.addEventListener('mouseleave', () => {
        deleteOption.style.background = 'transparent';
      });
 
      popupMenu.appendChild(editOption);
      popupMenu.appendChild(deleteOption);
 
      // Toggle popup on menu button click
      menuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isVisible = popupMenu.style.display === 'block';
        // Hide all other popups
        document.querySelectorAll('.popup-menu').forEach(menu => menu.style.display = 'none');
        if (!isVisible) {
          // Calculate position
          const rect = menuBtn.getBoundingClientRect();
          const menuWidth = 80;
          const menuHeight = 80;
          let top = rect.bottom + 4;
          let left = rect.right - menuWidth;
          if (top + menuHeight > window.innerHeight) {
            top = rect.top - menuHeight - 4;
          }
          if (left < 0) {
            left = rect.left;
          }
          popupMenu.style.top = top + 'px';
          popupMenu.style.left = left + 'px';
          popupMenu.style.display = 'block';
        } else {
          popupMenu.style.display = 'none';
        }
      });
 
      // Hide popup when clicking outside
      document.addEventListener('click', (e) => {
        if (!li.contains(e.target) && !popupMenu.contains(e.target)) {
          popupMenu.style.display = 'none';
        }
      });
 
      // Add send button
      const sendBtn = document.createElement('button');
      sendBtn.textContent = '➡️';
      sendBtn.style.fontSize = '12px';
      sendBtn.style.padding = '4px 8px';
      sendBtn.style.background = 'transparent';
      sendBtn.style.color = '#fff';
      sendBtn.style.border = 'none';
      sendBtn.style.borderRadius = '4px';
      sendBtn.style.cursor = 'pointer';
      sendBtn.style.position = 'absolute';
      sendBtn.style.bottom = '4px';
      sendBtn.style.right = '28px';
      sendBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sendMessage(item.question);
      });
 
      li.appendChild(sendBtn);
      li.appendChild(menuBtn);
      document.body.appendChild(popupMenu);
      li.style.marginBottom = '8px';
      li.style.padding = '8px';
      li.style.background = 'var(--bg)';
      li.style.borderRadius = '8px';
      li.style.border = '1px solid #1e9b86ff';
      li.style.color = 'var(--text)';
      li.style.fontSize = '14px';
      li.style.position = 'relative';
      list.appendChild(li);
    });
  }
}
 
// Speech recognition setup
let recognition;
if ('webkitSpeechRecognition' in window || 'SpeechRecognition' in window) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new SpeechRecognition();
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.lang = 'en-US';
 
  recognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    input.value += transcript;
    micBtn.style.background = '#004d40';
    micBtn.textContent = '🎤';
  };
 
  recognition.onerror = (event) => {
    console.error('Speech recognition error:', event.error);
    micBtn.style.background = '#004d40';
    micBtn.textContent = '🎤';
  };
 
  recognition.onend = () => {
    micBtn.style.background = '#004d40';
    micBtn.textContent = '🎤';
  };
} else {
  micBtn.disabled = true;
  micBtn.textContent = '❌';
}
 
// Mic button event
micBtn.addEventListener('click', () => {
  if (recognition) {
    if (micBtn.textContent === '🎤') {
      recognition.start();
      micBtn.style.background = '#ff9800';
      micBtn.textContent = '🎙️';
    } else {
      recognition.stop();
      micBtn.style.background = '#004d40';
      micBtn.textContent = '🎤';
    }
  }
});
 
// FAQ button events
document.querySelectorAll('.faq-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const query = btn.getAttribute('data-query');
    input.value = query;
    form.dispatchEvent(new Event('submit'));
  });
});
 
// Function to send a message programmatically
async function sendMessage(message) {
  const text = message.trim();
  if (!text) return;
  addMsg('user', text);
  // Add to previous questions
  previousQuestions.unshift({
    question: text,
    timestamp: new Date().toLocaleString()
  });
  localStorage.setItem('previousQuestions', JSON.stringify(previousQuestions));
  updatePreviousQuestions(previousQuestions);
 
  // Add loading indicator
  const loadingItem = document.createElement('div');
  loadingItem.className = 'msg bot';
  loadingItem.innerHTML = '<div class="bubble">⏳ Loading...</div>';
  chat.appendChild(loadingItem);
  chat.scrollTop = chat.scrollHeight;
 
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ message: text })
    });
 
    const data = await res.json();
 
    // Remove loading indicator
    chat.removeChild(loadingItem);
 
    // ✅ If the reply contains HTML tags, assume it's safe (from backend)
    // You can improve this by adding validation/sanitization server-side
    const isHTML = data.reply && /<[^>]+>/.test(data.reply);
    addMsg('bot', data.reply || 'No reply', isHTML);
  } catch (err) {
    // Remove loading indicator
    chat.removeChild(loadingItem);
    addMsg('bot', 'Error contacting bot.');
  }
}
 
// ✅ Add messages with option for HTML rendering
function addMsg(role, text, isHTML = false) {
  const item = document.createElement('div');
  item.className = 'msg ' + (role === 'user' ? 'user' : 'bot');
  item.innerHTML = '<div class="bubble">' +
    (isHTML ? text : text.replace(/</g,'&lt;').replace(/>/g,'&gt;')) +
    '</div>';
  chat.appendChild(item);
  chat.scrollTop = chat.scrollHeight;
}
 
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  addMsg('user', text);
  // Add to previous questions
  previousQuestions.unshift({
    question: text,
    timestamp: new Date().toLocaleString()
  });
  localStorage.setItem('previousQuestions', JSON.stringify(previousQuestions));
  updatePreviousQuestions(previousQuestions);
  input.value = '';
 
  // Add loading indicator
  const loadingItem = document.createElement('div');
  loadingItem.className = 'msg bot';
  loadingItem.innerHTML = '<div class="bubble">⏳ Loading...</div>';
  chat.appendChild(loadingItem);
  chat.scrollTop = chat.scrollHeight;
 
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
            headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ message: text })
    });
 
    const data = await res.json();
 
    // Remove loading indicator
    chat.removeChild(loadingItem);
 
    // ✅ If the reply contains HTML tags, assume it's safe (from backend)
    // You can improve this by adding validation/sanitization server-side
    const isHTML = data.reply && /<[^>]+>/.test(data.reply);
    addMsg('bot', data.reply || 'No reply', isHTML);
  } catch (err) {
    // Remove loading indicator
    chat.removeChild(loadingItem);
    addMsg('bot', 'Error contacting bot.');
  }
});
 
// Make the logo draggable to open a new tab
const logo = document.getElementById('chatbot-logo');
if (logo) {
  logo.draggable = true;
  logo.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/uri-list', window.location.href);
  });
}
 
// Function to exit sales order creation
function exitSalesOrder() {
  // Send a message to exit the sales order creation
  sendMessage('exit sales order');
}
 
</script>
`,
    { showLogout: false, background: 'linear-gradient(135deg, #e0f7fa 0%, #fff9c4 100%);', fullScreen: true },
    userName
  );
}
 
module.exports = { layout, signupView, signinView, chatView };
 