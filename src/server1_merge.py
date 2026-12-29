import os
import logging
import uuid
import time
from functools import wraps

from flask import Flask, request, jsonify, send_file
from flask_cors import CORS
from dotenv import load_dotenv
from openai import OpenAI
from groq import Groq

import fitz  # PyMuPDF – for large PDF handling
from pymongo import MongoClient
import datetime
from memori import Memori # Memori Integration

from utils import read_pdf, read_docx, read_excel, fetch_web_content, read_image
from fpdf import FPDF
from docx import Document
import pandas as pd
import re
import requests
from bs4 import BeautifulSoup
from duckduckgo_search import DDGS
from token_tracker import TokenTracker

# ----------------------------
# Logging Setup
# ----------------------------
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

# ----------------------------
# Environment Setup
# ----------------------------
load_dotenv()
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017/")
MONGO_DB_NAME = os.getenv("MONGO_DB_NAME", "ai_bot_db")

DEFAULT_OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-5.1-2025-11-13")
DEFAULT_GROQ_MODEL = "moonshotai/kimi-k2-instruct-0905"
GROQ_FALLBACKS = ["qwen/qwen3-32b"]

# Groq max output tokens (fixed)
GROQ_MAX_OUTPUT_TOKENS = 16000  # must be <= 16384

# ----------------------------
# Client Initialization
# ----------------------------
openai_client = OpenAI(api_key=OPENAI_API_KEY) if OPENAI_API_KEY else None
groq_client = Groq(api_key=GROQ_API_KEY) if GROQ_API_KEY else None

# ----------------------------
# Memori Initialization
# ----------------------------
if OPENAI_API_KEY:
    try:
        logging.info("🧠 Initializing Memori...")
        memori = Memori(
            openai_api_key=OPENAI_API_KEY,
            database_suffix="v2"
        )
        memori.enable()
        logging.info("✅ Memori enabled")
    except Exception as e:
        logging.error(f"❌ Failed to initialize Memori: {e}")
        logging.warning("⚠️ Continuing without memory features.")

# ----------------------------
# MongoDB Setup
# ----------------------------
mongo_client = MongoClient(MONGO_URI)
db = mongo_client[MONGO_DB_NAME]
chats_collection = db["chats"]

# ----------------------------
# Token Tracker
# ----------------------------
token_tracker = TokenTracker(db)

# ----------------------------
# Flask App Setup
# ----------------------------
app = Flask(__name__)
CORS(app, resources={r"/*": {"origins": "*"}})

# ----------------------------
# In-memory Stores
# ----------------------------
uploaded_docs = {}
chat_history = {}

# ----------------------------
# Global Temperature (adjustable)
# ----------------------------
current_temperature = 0.7

# ============================================================
# 🔽 CHUNKING + LARGE PDF HANDLING
# ============================================================

MAX_TOKENS_PER_CHUNK = 30000  # for OpenAI only
CHUNK_OVERLAP = 200
MAX_FILE_SIZE_MB = 200

def read_pdf_stream(file_storage):
    """Large-safe PDF reader (page-by-page)"""
    file_storage.stream.seek(0)
    pdf_bytes = file_storage.read()
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")

    full_text = []
    for page_num in range(len(doc)):
        page = doc[page_num]
        text = page.get_text() or ""
        full_text.append(f"--- Page {page_num+1} ---\n{text}")

    return "\n\n".join(full_text)


def chunk_text(text, max_tokens=MAX_TOKENS_PER_CHUNK, overlap=CHUNK_OVERLAP):
    max_chars = max_tokens * 4
    overlap_chars = overlap * 4

    chunks = []
    start = 0

    while start < len(text):
        end = start + max_chars

        if end < len(text):
            bp = text.rfind("\n\n", start, end)
            if bp == -1:
                bp = text.rfind(". ", start, end)
            if bp != -1:
                end = bp + 1

        chunks.append(text[start:end])
        start = max(0, end - overlap_chars)

    logging.info(f"📄 Chunked into {len(chunks)} parts")
    return chunks


def process_large_content(question, content, provider, history, wants_file=False):
    """Chunk-based document processing with file generation support"""

    estimated_tokens = len(content) / 4

    # ✅ If small, use original behavior unchanged
    if estimated_tokens < MAX_TOKENS_PER_CHUNK:
        logging.info("✅ Small content, using original flow")

        if wants_file:
            system_prompt = (
                "You are an AI assistant that generates documents. "
                "The user wants to generate a downloadable file. "
                "Provide ONLY the structured content they requested, formatted properly. "
                "Use Markdown formatting with headings (# ##), **bold**, lists, and tables. "
                "Do NOT include conversational text or instructions on how to save the file. "
                "Output ONLY the document content itself. "
                "At the end, add EXACTLY this line: '%%FILE_READY%%'"
            )
        else:
            system_prompt = (
                "You are ChatGPT – a natural, conversational AI assistant. "
                "Answer questions based on the provided document context when relevant. "
                "If the user's question is unrelated, respond helpfully anyway. "
                "You always use Markdown formatting (with headings, **bold**, lists, and code blocks where useful). "
                "Keep a friendly, intelligent, and natural tone – like a real conversation."
            )

        messages = [
            {"role": "system", "content": system_prompt}
        ] + history + [
            {"role": "user", "content": f"Document context:\n{content}\n\nUser question: {question}"}
        ]

        if provider == "groq":
            return query_groq_llama(messages)
        else:
            return query_openai_chat(messages)

    # ✅ Large content → chunk
    logging.info("📊 Large document detected, switching to chunking mode")

    chunks = chunk_text(content)
    chunk_summaries = []

    for i, chunk in enumerate(chunks):
        logging.info(f"📄 Processing chunk {i+1}/{len(chunks)}")

        messages = [
            {"role": "system", "content": "Summarize this document chunk related to the user's question."},
            {"role": "user", "content": f"Question: {question}\n\nChunk:\n{chunk}"}
        ]

        if provider == "groq":
            summary = query_groq_llama(messages, max_tokens=30000)
        else:
            summary = query_openai_chat(messages, max_tokens=30000)

        chunk_summaries.append(summary)

    combined = "\n\n".join(chunk_summaries)

    if wants_file:
        system_prompt = (
            "You are an AI assistant that generates documents. "
            "The user wants a downloadable file based on the summarized content. "
            "Provide ONLY structured content, no conversational text. "
            "Use Markdown formatting. At the end, add: '%%FILE_READY%%'"
        )
    else:
        system_prompt = (
            "You are ChatGPT – a helpful AI assistant. "
            "Answer based on summarized chunks while keeping the original style."
        )

    final_messages = [
        {"role": "system", "content": system_prompt}
    ] + history + [
        {"role": "user", "content": f"Question: {question}\n\nSummarized content:\n{combined}"}
    ]

    if provider == "groq":
        return query_groq_llama(final_messages)
    else:
        return query_openai_chat(final_messages)


# ============================================================
# QUERY FUNCTIONS
# ============================================================

def query_openai_chat(messages, temperature=None, max_tokens=30000):
    if not OPENAI_API_KEY:
        raise RuntimeError("❌ OPENAI_API_KEY missing in .env")

    temp = temperature if temperature is not None else current_temperature

    try:
        completion = openai_client.chat.completions.create(
            model=DEFAULT_OPENAI_MODEL,
            messages=messages,
            temperature=temp,
            max_completion_tokens=max_tokens,
        )
        content = completion.choices[0].message.content.strip()
        usage = completion.usage
        usage_dict = {
            "prompt_tokens": usage.prompt_tokens,
            "completion_tokens": usage.completion_tokens,
            "total_tokens": usage.total_tokens
        }
        token_tracker.add_usage('openai', usage_dict)
        logging.info(f"Token Usage (OpenAI): {usage_dict}")
        return content
    except Exception as e:
        logging.error(f"OpenAI Error: {e}")
        return f"❌ OpenAI API call failed: {e}"


def query_groq_llama(messages, temperature=None, max_tokens=30000):
    if not GROQ_API_KEY:
        raise RuntimeError("❌ GROQ_API_KEY missing in .env")

    temp = temperature if temperature is not None else current_temperature

    for model in [DEFAULT_GROQ_MODEL] + GROQ_FALLBACKS:
        try:
            completion = groq_client.chat.completions.create(
                model=model,
                messages=messages,
                temperature=temp,
                max_completion_tokens=max_tokens,
                stream=False  # ✅ CHANGED: Disabled streaming to get usage data
            )

            response_text = completion.choices[0].message.content.strip()
            
            # Remove <think> tags
            response_text = re.sub(r'<think>.*?</think>', '', response_text, flags=re.DOTALL | re.IGNORECASE).strip()
            
            # ✅ Track token usage for Groq
            if hasattr(completion, 'usage') and completion.usage:
                usage = completion.usage
                usage_dict = {
                    "prompt_tokens": usage.prompt_tokens,
                    "completion_tokens": usage.completion_tokens,
                    "total_tokens": usage.total_tokens
                }
                token_tracker.add_usage('groq', usage_dict)
                logging.info(f"Token Usage (Groq): {usage_dict}")
            else:
                logging.warning("⚠️ Groq response did not include usage data")
            
            return response_text
        except Exception as e:
            logging.error(f"Groq model error {model}: {e}")

    return "❌ All Groq model fallbacks failed."


# ============================================================
# WEB SEARCH FUNCTIONALITY
# ============================================================

def search_web(query, num_results=5):
    """
    Search web with recent results only (last days/weeks/months).
    """
    try:
        with DDGS() as ddgs:
            results = []

            search_results = ddgs.text(
                query,
                max_results=num_results,
            )

            for result in search_results:
                results.append({
                    "title": result.get("title", ""),
                    "url": result.get("href", ""),
                    "snippet": result.get("body", "")
                })

            logging.info(f"🔍 Found {len(results)} FRESH web results for: {query}")
            return results

    except Exception as e:
        logging.error(f"❌ Web search error: {e}")
        return []


def format_search_results(results):
    """Format search results into a readable string for AI context"""
    if not results:
        return "No search results found."
    
    formatted = "🌐 Web Search Results:\n\n"
    for idx, result in enumerate(results, 1):
        formatted += f"{idx}. **{result['title']}**\n"
        formatted += f"   URL: {result['url']}\n"
        formatted += f"   {result['snippet']}\n\n"
    
    return formatted


# ============================================================
# ✅ IMPROVED FILE GENERATION SYSTEM
# ============================================================

def detect_file_generation_intent(question, answer=""):
    """
    Detect if user wants to generate/download a file.
    Now checks BOTH the question AND the answer for comprehensive detection.
    """
    question_lower = question.lower()
    
    # Check for explicit file generation keywords in question
    file_keywords = [
        r'\b(generate|create|make|build|prepare|write)\s+(a\s+)?(pdf|excel|word|docx|doc|txt|file|document|resume|report|proposal)',
        r'\b(give|send|provide|show)\s+me\s+(a\s+)?(pdf|excel|word|docx|resume|document|file)',
        r'\b(export|download|save)\s+(as|to|in)\s+(pdf|excel|word|docx|txt)',
        r'\bas\s+(a\s+)?(pdf|excel|word|docx|txt)',
        r'\bin\s+(pdf|excel|word|docx|txt)\s+format',
        r'\bpdf\s+file\b',
        r'\bexcel\s+(file|sheet|spreadsheet)\b',
        r'\bword\s+(file|doc|document)\b',
    ]
    
    for pattern in file_keywords:
        if re.search(pattern, question_lower):
            logging.info(f"✅ File generation detected in question: {pattern}")
            return True
    
    # Check answer for file-ready indicator
    if answer and "%%FILE_READY%%" in answer:
        logging.info("✅ File ready marker detected in answer")
        return True
    
    # Check if answer contains structured content that looks like a document
    if answer:
        answer_lower = answer.lower()
        
        # Check for document-like structure (multiple headings)
        heading_count = len(re.findall(r'^#+\s+', answer, re.MULTILINE))
        if heading_count >= 3:
            # Also check if question mentioned file/document
            if any(word in question_lower for word in ['resume', 'cv', 'report', 'proposal', 'document', 'letter', 'template']):
                logging.info("✅ Structured document detected with file request context")
                return True
    
    return False


def extract_file_content_and_type(question, answer):
    """
    Extract what content should be saved and in what format.
    Returns: (content_to_save, file_type)
    """
    question_lower = question.lower()
    
    # Determine file type from question
    file_type = 'pdf'  # default
    if re.search(r'\b(excel|xlsx|xls|spreadsheet)\b', question_lower):
        file_type = 'excel'
    elif re.search(r'\b(word|docx|doc)\b', question_lower):
        file_type = 'word'
    elif re.search(r'\b(txt|text)\b', question_lower):
        file_type = 'txt'
    
    # Remove the file ready marker if present
    content = answer.replace("%%FILE_READY%%", "").strip()
    
    # Remove common conversational phrases at the start
    conversational_patterns = [
        r"^here['\"]?s\s+(a\s+|your\s+|the\s+)?(demo\s+)?resume.*?[:\n]",
        r"^i['\"]?ve\s+(created|prepared|made|generated).*?[:\n]",
        r"^(sure|okay|alright)[,!.\s]+here.*?[:\n]",
        r"^below\s+is.*?[:\n]",
    ]
    
    for pattern in conversational_patterns:
        content = re.sub(pattern, '', content, flags=re.IGNORECASE | re.MULTILINE)
    
    # Remove instructions about how to save the file (common in AI responses)
    instruction_markers = [
        r"\n##?\s*how to (turn this into|save|convert|export).*?$",
        r"\n##?\s*(option \d+|steps?):.*?$",
        r"\n>\s*i['\"]?m not able to directly generate.*?$",
    ]
    
    for marker in instruction_markers:
        content = re.sub(marker, '', content, flags=re.IGNORECASE | re.MULTILINE | re.DOTALL)
    
    # Clean up any trailing instructional text
    if "would you like me to" in content.lower():
        parts = content.split("\n\n")
        filtered_parts = []
        for part in parts:
            if not re.search(r'would you like|shall i|want me to|i can|let me know', part.lower()):
                filtered_parts.append(part)
            else:
                break  # Stop once we hit conversational follow-up
        content = "\n\n".join(filtered_parts)
    
    return content.strip(), file_type


def generate_pdf(content, filename="document.pdf"):
    """Generate PDF from markdown/text content with full Unicode support"""
    from reportlab.lib.pagesizes import letter
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import inch
    from reportlab.lib.enums import TA_LEFT
    import re
    
    filepath = f"temp/{filename}"
    os.makedirs("temp", exist_ok=True)
    
    # Remove only emojis, keep all other symbols
    emoji_pattern = re.compile("["
        u"\U0001F600-\U0001F64F"  # emoticons
        u"\U0001F300-\U0001F5FF"  # symbols & pictographs
        u"\U0001F680-\U0001F6FF"  # transport & map symbols
        u"\U0001F1E0-\U0001F1FF"  # flags
        u"\U00002702-\U000027B0"
        u"\U000024C2-\U0001F251"
        "]+", flags=re.UNICODE)
    
    content = emoji_pattern.sub('', content)
    
    # Create PDF
    doc = SimpleDocTemplate(filepath, pagesize=letter)
    styles = getSampleStyleSheet()
    
    # Custom styles
    styles.add(ParagraphStyle(
        name='CustomHeading1',
        parent=styles['Heading1'],
        fontSize=18,
        spaceAfter=12,
        textColor='black'
    ))
    
    styles.add(ParagraphStyle(
        name='CustomHeading2',
        parent=styles['Heading2'],
        fontSize=15,
        spaceAfter=10,
        textColor='black'
    ))
    
    styles.add(ParagraphStyle(
        name='CustomHeading3',
        parent=styles['Heading3'],
        fontSize=13,
        spaceAfter=8,
        textColor='black'
    ))
    
    story = []
    
    for line in content.split('\n'):
        line = line.strip()
        
        if not line:
            story.append(Spacer(1, 0.2*inch))
            continue
        
        # Convert markdown bold (**text**) to HTML bold
        line = re.sub(r'\*\*(.*?)\*\*', r'<b>\1</b>', line)
        
        # Handle headings
        if line.startswith('### '):
            story.append(Paragraph(line[4:], styles['CustomHeading3']))
        elif line.startswith('## '):
            story.append(Paragraph(line[3:], styles['CustomHeading2']))
        elif line.startswith('# '):
            story.append(Paragraph(line[2:], styles['CustomHeading1']))
        else:
            # Regular text
            story.append(Paragraph(line, styles['Normal']))
    
    doc.build(story)
    return filepath


def generate_word(content, filename="document.docx"):
    """Generate Word document from content"""
    doc = Document()
    
    # Remove markdown for cleaner Word doc
    clean_content = re.sub(r'```[\w]*\n', '', content)
    clean_content = re.sub(r'```', '', clean_content)
    
    for line in clean_content.split('\n'):
        line = line.strip()
        if line.startswith('# '):
            doc.add_heading(line[2:], level=1)
        elif line.startswith('## '):
            doc.add_heading(line[3:], level=2)
        elif line.startswith('### '):
            doc.add_heading(line[4:], level=3)
        elif line:
            # Handle bold text
            if '**' in line:
                p = doc.add_paragraph()
                parts = line.split('**')
                for i, part in enumerate(parts):
                    if i % 2 == 0:
                        p.add_run(part)
                    else:
                        p.add_run(part).bold = True
            else:
                doc.add_paragraph(line)
    
    filepath = f"temp/{filename}"
    os.makedirs("temp", exist_ok=True)
    doc.save(filepath)
    return filepath


def generate_txt(content, filename="document.txt"):
    """Generate plain text file"""
    clean_content = re.sub(r'[#*`]', '', content)
    
    filepath = f"temp/{filename}"
    os.makedirs("temp", exist_ok=True)
    
    with open(filepath, 'w', encoding='utf-8') as f:
        f.write(clean_content)
    
    return filepath


def generate_excel(content, filename="document.xlsx"):
    """Generate Excel from table-like content or structured data"""
    lines = [line.strip() for line in content.split('\n') if line.strip()]
    
    # Try to detect table structure
    data = []
    headers = None
    
    for line in lines:
        if '|' in line:  # Markdown table
            cells = [cell.strip() for cell in line.split('|') if cell.strip()]
            if not headers and cells:
                headers = cells
            elif cells:
                data.append(cells)
    
    if not data:
        # If no table, create a simple one-column sheet
        data = [[line] for line in lines if not line.startswith('#')]
        headers = ['Content']
    
    df = pd.DataFrame(data, columns=headers if headers else None)
    
    filepath = f"temp/{filename}"
    os.makedirs("temp", exist_ok=True)
    df.to_excel(filepath, index=False)
    return filepath


# ============================================================
# ROUTES
# ============================================================

@app.route("/", methods=["GET"])
def index():
    return jsonify({"status": "ok", "message": "Unified Chat Backend (OpenAI + Groq) running 🚀"})


@app.route("/ask", methods=["POST"])
def ask():
    body = request.get_json(force=True, silent=True) or {}
    question = body.get("question", "").strip()
    session_id = body.get("session_id") or str(uuid.uuid4())
    chat_mode = body.get("chat_mode", "normal").lower()
    provider = body.get("provider", "openai").lower()

    logging.info(f"📩 Received /ask request: session_id={session_id}, chat_mode={chat_mode}, provider={provider}")

    if not question:
        logging.error("❌ Question missing in request")
        return jsonify({"error": "question missing"}), 400
    if provider not in ["openai", "groq"]:
        return jsonify({"error": "invalid provider"}), 400

    # --- Load History ---
    history = []
    if chat_mode == "normal":
        # Try to get from MongoDB
        logging.info(f"🔍 [Normal Mode] Fetching history from MongoDB for session {session_id}")
        chat_doc = chats_collection.find_one({"session_id": session_id})
        if chat_doc:
            history = chat_doc.get("history", [])
            logging.info(f"✅ Found {len(history)} messages in history")
        else:
            # Fallback to in-memory if not in DB
            logging.info("⚠️ No history found in MongoDB, checking in-memory fallback")
            history = chat_history.get(session_id, [])
    else:
        # Temporary mode: use in-memory only
        logging.info(f"🧠 [Temporary Mode] Fetching history from memory for session {session_id}")
        history = chat_history.get(session_id, [])

    # ✅ Check if user wants file generation
    wants_file = detect_file_generation_intent(question, "")
    
    # ✅ Build system prompt based on file generation intent
    if wants_file:
        system_prompt = (
            "You are ChatGPT – a helpful AI assistant specialized in document generation. "
            "The user has requested to create a document/file. "
            "Your task: Generate ONLY the structured content they need, properly formatted. "
            "Use Markdown formatting: # for headings, ## for subheadings, **bold**, lists, tables. "
            "Do NOT include conversational phrases like 'Here's your document' or 'I've prepared'. "
            "Do NOT include instructions on how to save or convert the file. "
            "Output ONLY the clean document content itself. "
            "IMPORTANT: At the very end of your response, add exactly this marker: %%FILE_READY%%"
        )
    else:
        system_prompt = (
            "You are ChatGPT – a helpful, friendly, and intelligent conversational assistant. "
            "You respond in a natural, human-like way while **always formatting using Markdown**. "
            "That means:\n"
            "- Use `#` or `##` for headings.\n"
            "- Use **bold** for key terms or emphasis.\n"
            "- Use bullet points, numbered lists, or code blocks when it helps readability.\n"
            "- Keep tone conversational and warm – like ChatGPT.\n"
            "- End responses with a natural follow-up question to keep the flow going.\n\n"
            "When the user provides templates or asks for structured writing (like proposals or reports), "
            "follow the structure **but never invent names, companies, people, emails, or signatures** "
            "unless they are explicitly given in the input. "
            "If any field is missing, leave it generic like '[Name]' or '[Company]'.\n\n"
            "**IMPORTANT**: You have access to the full conversation history. "
            "When the user refers to something from earlier in the conversation (like 'his age', 'tell me more', 'what about him'), "
            "use the context from previous messages to provide a relevant answer. "
            "The conversation history is provided in the messages array with 'user' and 'assistant' roles."
        )

    # ✅ Build messages array correctly
    messages = [{"role": "system", "content": system_prompt}]
    messages.extend(history)  # Add full conversation history
    messages.append({"role": "user", "content": question})  # Add current question
    
    logging.info(f"📤 Sending to AI: {len(messages)} total messages (1 system + {len(history)} history + 1 current)")

    # --- Call appropriate model ---
    if provider == "groq":
        answer = query_groq_llama(messages)
    else:
        answer = query_openai_chat(messages)

    # Update history with both user question and assistant answer
    history.append({"role": "user", "content": question})
    history.append({"role": "assistant", "content": answer})

    # --- Save History ---
    if chat_mode == "normal":
        # Upsert to MongoDB
        logging.info(f"💾 [Normal Mode] Saving chat to MongoDB: session_id={session_id}")
        chats_collection.update_one(
            {"session_id": session_id},
            {"$set": {"history": history, "updated_at": datetime.datetime.utcnow()}},
            upsert=True
        )
        # Also update in-memory for consistency
        chat_history[session_id] = history 
    else:
        # Temporary: only in-memory
        logging.info(f"🧠 [Temporary Mode] Updating in-memory history only: session_id={session_id}")
        chat_history[session_id] = history

    # ✅ Check for file generation after receiving answer
    should_generate = detect_file_generation_intent(question, answer)
    file_url = None
    file_type = None
    
    if should_generate:
        content_to_save, file_type = extract_file_content_and_type(question, answer)
        timestamp = int(time.time())
        
        try:
            if file_type == 'pdf':
                filepath = generate_pdf(content_to_save, f"document_{timestamp}.pdf")
            elif file_type == 'excel':
                filepath = generate_excel(content_to_save, f"document_{timestamp}.xlsx")
            elif file_type == 'word':
                filepath = generate_word(content_to_save, f"document_{timestamp}.docx")
            elif file_type == 'txt':
                filepath = generate_txt(content_to_save, f"document_{timestamp}.txt")
            
            file_url = f"/download/{os.path.basename(filepath)}"
            logging.info(f"✅ File generated: {filepath}")
        except Exception as e:
            logging.error(f"❌ File generation failed: {e}")

    # Clean answer for display (remove marker)
    display_answer = answer.replace("%%FILE_READY%%", "").strip()

    return jsonify({
        "answer": display_answer,
        "session_id": session_id,
        "provider": provider,
        "chat_mode": chat_mode,
        "file_generated": should_generate,
        "file_url": file_url,
        "file_type": file_type
    })


@app.route("/web-search", methods=["POST"])
def web_search():
    """Perform web search and return results with AI-generated answer"""
    body = request.get_json(force=True, silent=True) or {}
    query = body.get("query", "").strip()
    provider = body.get("provider", "openai").lower()
    session_id = body.get("session_id") or str(uuid.uuid4())
    chat_mode = body.get("chat_mode", "normal").lower()
    
    if not query:
        return jsonify({"error": "query missing"}), 400
    
    # Load History based on chat_mode
    history = []
    if chat_mode == "normal":
        chat_doc = chats_collection.find_one({"session_id": session_id})
        if chat_doc:
            history = chat_doc.get("history", [])
        else:
            history = chat_history.get(session_id, [])
    else:
        history = chat_history.get(session_id, [])
    
    # Perform web search
    search_results = search_web(query, num_results=5)
    
    if not search_results:
        return jsonify({
            "answer": "❌ Unable to perform web search at this time. Please try again.",
            "session_id": session_id,
            "search_results": []
        })
    
    # Format results for AI context
    search_context = format_search_results(search_results)
    
    # Create prompt with search context
    system_prompt = (
        "You are ChatGPT — a helpful AI assistant with web search capabilities. "
        "The user asked a question that requires current information from the web. "
        "Below are the search results. Use them to provide an accurate, well-formatted answer. "
        "Always cite sources by mentioning the website name or URL. "
        "Use Markdown formatting for better readability."
    )
    
    messages = [
        {"role": "system", "content": system_prompt}
    ] + history + [
        {"role": "user", "content": f"Search Query: {query}\n\n{search_context}\n\nBased on these search results, please provide a comprehensive answer."}
    ]
    
    # Get AI response
    if provider == "groq":
        answer = query_groq_llama(messages)
    else:
        answer = query_openai_chat(messages)
    
    # Update history
    history.append({"role": "user", "content": query})
    history.append({"role": "assistant", "content": answer})
    
    # Save history based on chat_mode
    if chat_mode == "normal":
        chats_collection.update_one(
            {"session_id": session_id},
            {"$set": {"history": history, "updated_at": datetime.datetime.utcnow()}},
            upsert=True
        )
        chat_history[session_id] = history
    else:
        chat_history[session_id] = history
    
    return jsonify({
        "answer": answer,
        "session_id": session_id,
        "provider": provider,
        "chat_mode": chat_mode,
        "search_results": search_results
    })


@app.route("/upload-file", methods=["POST"])
def upload_file():
    files = request.files.getlist("files")

    if not files:
        return jsonify({"error": "no files uploaded"}), 400

    all_contents = []

    for file in files:
        filename = file.filename.lower()

        # ✅ PDF now uses stream reader when large
        if filename.endswith(".pdf"):
            content = read_pdf_stream(file)
        elif filename.endswith(".docx"):
            content = read_docx(file)
        elif filename.endswith((".xls", ".xlsx")):
            content = read_excel(file)
        elif filename.endswith((".jpg", ".jpeg", ".png")):
            content = read_image(file)
        else:
            file.stream.seek(0)
            content = file.read().decode("utf-8", errors="ignore")

        all_contents.append(content)

    session_id = str(uuid.uuid4())
    uploaded_docs[session_id] = "\n\n".join(all_contents)
    chat_history[session_id] = []

    return jsonify({"message": "files uploaded", "session_id": session_id})


@app.route("/ask-file", methods=["POST"])
def ask_file():
    body = request.get_json(force=True, silent=True)
    session_id = body.get("session_id")
    question = body.get("question")
    provider = body.get("provider", "openai").lower()
    chat_mode = body.get("chat_mode", "normal").lower()

    if not session_id or session_id not in uploaded_docs:
        return jsonify({"error": "invalid session_id"}), 400

    content = uploaded_docs[session_id]
    
    # --- Load History ---
    history = []
    if chat_mode == "normal":
        chat_doc = chats_collection.find_one({"session_id": session_id})
        if chat_doc:
            history = chat_doc.get("history", [])
        else:
            history = chat_history.get(session_id, [])
    else:
        history = chat_history.get(session_id, [])

    # ✅ Check if user wants file generation
    wants_file = detect_file_generation_intent(question, "")
    
    # Use chunking processor with file generation support
    answer = process_large_content(question, content, provider, history, wants_file)

    history.append({"role": "user", "content": question})
    history.append({"role": "assistant", "content": answer})
    
    # --- Save History ---
    if chat_mode == "normal":
        chats_collection.update_one(
            {"session_id": session_id},
            {"$set": {"history": history, "updated_at": datetime.datetime.utcnow()}},
            upsert=True
        )
        chat_history[session_id] = history
    else:
        chat_history[session_id] = history

    # ✅ Check for file generation after answer
    should_generate = detect_file_generation_intent(question, answer)
    file_url = None
    file_type = None
    
    if should_generate:
        content_to_save, file_type = extract_file_content_and_type(question, answer)
        timestamp = int(time.time())
        
        try:
            if file_type == 'pdf':
                filepath = generate_pdf(content_to_save, f"document_{timestamp}.pdf")
            elif file_type == 'excel':
                filepath = generate_excel(content_to_save, f"document_{timestamp}.xlsx")
            elif file_type == 'word':
                filepath = generate_word(content_to_save, f"document_{timestamp}.docx")
            elif file_type == 'txt':
                filepath = generate_txt(content_to_save, f"document_{timestamp}.txt")
            
            file_url = f"/download/{os.path.basename(filepath)}"
            logging.info(f"✅ File generated: {filepath}")
        except Exception as e:
            logging.error(f"❌ File generation failed: {e}")

    # Clean answer for display
    display_answer = answer.replace("%%FILE_READY%%", "").strip()

    return jsonify({
        "answer": display_answer,
        "file_generated": should_generate,
        "file_url": file_url,
        "file_type": file_type
    })


@app.route("/reset-memory", methods=["POST"])
def reset_memory():
    body = request.get_json(force=True, silent=True) or {}
    session_id = body.get("session_id")
    chat_mode = body.get("chat_mode", "normal").lower()

    if session_id:
        uploaded_docs.pop(session_id, None)
        chat_history.pop(session_id, None)
        
        if chat_mode == "normal":
            chats_collection.delete_one({"session_id": session_id})
            
    return jsonify({"message": "Memory reset successfully"})


@app.route("/set-temperature", methods=["POST"])
def set_temperature():
    global current_temperature
    data = request.get_json(force=True, silent=True) or {}
    new_temp = data.get("temperature")
    if new_temp is None or not (0 <= float(new_temp) <= 1):
        return jsonify({"error": "Temperature must be between 0 and 1"}), 400

    current_temperature = float(new_temp)
    logging.info(f"🌡️ Temperature updated to {current_temperature}")
    return jsonify({"message": f"Temperature set to {current_temperature}"})


@app.route("/get-temperature", methods=["GET"])
def get_temperature():
    return jsonify({"temperature": current_temperature})


@app.route("/history", methods=["GET"])
def get_history():
    session_id = request.args.get("session_id")
    chat_mode = request.args.get("chat_mode", "normal").lower()

    if not session_id:
        return jsonify({"error": "session_id missing"}), 400

    logging.info(f"📜 Fetching history for session_id={session_id}, chat_mode={chat_mode}")

    history = []
    
    if chat_mode == "normal":
        # Try MongoDB first
        chat_doc = chats_collection.find_one({"session_id": session_id})
        if chat_doc:
            history = chat_doc.get("history", [])
            logging.info(f"✅ Found {len(history)} messages in MongoDB")
        else:
            # Fallback to memory (e.g. if not yet saved or just created)
            history = chat_history.get(session_id, [])
            logging.info(f"⚠️ Not in DB, found {len(history)} messages in memory")
    else:
        # Temporary mode: memory only
        history = chat_history.get(session_id, [])
        logging.info(f"🧠 [Temporary] Found {len(history)} messages in memory")

    return jsonify({"history": history, "session_id": session_id, "chat_mode": chat_mode})


@app.route("/delete-chat", methods=["POST"])
def delete_chat():
    """Delete a chat session from both memory and database"""
    body = request.get_json(force=True, silent=True) or {}
    session_id = body.get("session_id")
    
    if not session_id:
        return jsonify({"error": "session_id missing"}), 400
    
    logging.info(f"🗑️ Deleting chat session: {session_id}")
    
    # Remove from in-memory stores
    uploaded_docs.pop(session_id, None)
    chat_history.pop(session_id, None)
    
    # Delete from MongoDB
    result = chats_collection.delete_one({"session_id": session_id})
    
    if result.deleted_count > 0:
        logging.info(f"✅ Deleted chat from MongoDB: {session_id}")
    else:
        logging.warning(f"⚠️ Chat not found in MongoDB: {session_id}")
    
    return jsonify({
        "message": "Chat deleted successfully",
        "session_id": session_id,
        "deleted_from_db": result.deleted_count > 0
    })


@app.route("/download/<filename>", methods=["GET"])
def download_file(filename):
    """Serve generated files for download"""
    filepath = os.path.join("temp", filename)
    if not os.path.exists(filepath):
        return jsonify({"error": "File not found"}), 404
    
    return send_file(filepath, as_attachment=True, download_name=filename)

# =============================================================================
# TOKEN USAGE ENDPOINTS
# =============================================================================

@app.route("/token-usage", methods=["GET"])
def get_token_usage():
    """Legacy endpoint - Get current token usage statistics"""
    try:
        usage_data = token_tracker.get_overall_usage()
        return jsonify(usage_data)
    except Exception as e:
        logging.error(f"❌ Error getting token usage: {e}")
        return jsonify({"error": str(e)}), 500


@app.route("/token-usage/overall", methods=["GET"])
def get_overall_token_usage():
    """Get overall token usage statistics across all time"""
    try:
        usage_data = token_tracker.get_overall_usage()
        return jsonify({"status": "success", "data": usage_data})
    except Exception as e:
        logging.error(f"❌ Error getting overall token usage: {e}")
        return jsonify({"status": "error", "error": str(e)}), 500


@app.route("/token-usage/daily", methods=["GET"])
def get_daily_token_usage():
    """Get daily token usage for a specific date"""
    try:
        date = request.args.get("date")
        usage_data = token_tracker.get_daily_usage(date)
        return jsonify({"status": "success", "data": usage_data})
    except Exception as e:
        logging.error(f"❌ Error getting daily token usage: {e}")
        return jsonify({"status": "error", "error": str(e)}), 500


@app.route("/token-usage/history", methods=["GET"])
def get_usage_history():
    """Get token usage history for the last N days"""
    try:
        days = int(request.args.get("days", 7))
        if days < 1 or days > 365:
            return jsonify({"status": "error", "error": "Days must be between 1 and 365"}), 400
        history_data = token_tracker.get_usage_history(days)
        return jsonify({"status": "success", "days": days, "data": history_data})
    except ValueError:
        return jsonify({"status": "error", "error": "Invalid days parameter"}), 400
    except Exception as e:
        logging.error(f"❌ Error getting usage history: {e}")
        return jsonify({"status": "error", "error": str(e)}), 500


@app.route("/token-usage/stats", methods=["GET"])
def get_token_usage_stats():
    """Get comprehensive token usage statistics"""
    try:
        overall = token_tracker.get_overall_usage()
        daily = token_tracker.get_daily_usage()
        history = token_tracker.get_usage_history(7)
        return jsonify({
            "status": "success",
            "data": {"overall": overall, "today": daily, "last_7_days": history}
        })
    except Exception as e:
        logging.error(f"❌ Error getting token usage stats: {e}")
        return jsonify({"status": "error", "error": str(e)}), 500


@app.route("/token-usage/reset", methods=["POST"])
def reset_token_usage():
    """Reset token usage data"""
    try:
        body = request.get_json(force=True, silent=True) or {}
        scope = body.get("scope", "daily").lower()
        
        if scope == "all":
            success = token_tracker.reset_all_usage()
            if success:
                return jsonify({"status": "success", "message": "All token usage data has been reset"})
            else:
                return jsonify({"status": "error", "error": "Failed to reset usage data"}), 500
        elif scope == "daily":
            date = body.get("date")
            success = token_tracker.reset_daily_usage(date)
            if success:
                return jsonify({"status": "success", "message": f"Daily token usage data has been reset for {date or 'today'}"})
            else:
                return jsonify({"status": "error", "error": "Failed to reset daily usage data"}), 500
        else:
            return jsonify({"status": "error", "error": "Invalid scope. Use 'all' or 'daily'"}), 400
    except Exception as e:
        logging.error(f"❌ Error resetting token usage: {e}")
        return jsonify({"status": "error", "error": str(e)}), 500

# =============================================================================
# END OF TOKEN USAGE ENDPOINTS
# =============================================================================


# ----------------------------
# Run
# ----------------------------
if __name__ == "__main__":
    logging.info("🚀 Server running with ALL FEATURES: MongoDB, Memori, File Generation, Web Search, Token Tracking")
    app.run(host="0.0.0.0", port=5000, debug=True)