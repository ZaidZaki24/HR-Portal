import asyncio
import os
import edge_tts

OUTPUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "frontend", "public", "audio"))

AUDIO_SCRIPTS = [
    {
        "filename": "cointelligence_short.mp3",
        "voice": "en-US-ChristopherNeural",
        "text": """
        Welcome to Tempo by JazzWorld. This is a 10-minute Tempo Short on Co-Intelligence: Living and Working with AI, by Ethan Mollick, recommended by Aamir Ibrahim, Chief Executive Officer.
        
        Artificial intelligence is not just a software tool; it is an intellectual collaborator. When approaching AI at Jazz, think of the Centaur model. In ancient mythology, a centaur is half human, half horse. In modern work, a Centaur workflow divides tasks cleanly between human strategic judgment and machine computational velocity. You do not abdicate your responsibility to the model; you direct it, interrogate its outputs, and ground it in our corporate reality.
        
        Rule number one: Always invite AI to the table. Whether drafting a business case, analyzing churn in customer segments, or summarizing complex regulatory filings, start with an AI draft. But rule number two is equally non-negotiable: Be the critical human in the loop. Inspect the logic, challenge the assumptions, and ensure our ethics remain uncompromised.
        
        As you commute today, reflect on one task you do every week that consumes cognitive bandwidth. Try Monday: Open your enterprise assistant and co-create that workflow. Tune in. Level up.
        """
    },
    {
        "filename": "leader_voice_aamir.mp3",
        "voice": "en-GB-RyanNeural",
        "text": """
        Hi everyone, this is Aamir. I picked Co-Intelligence for our Leadership Library because AI is not a distant wave; it is transforming how telecom operators create value right now. What stood out to me was Ethan Mollick's insistence that we treat AI as an eager intern who never sleeps, but needs clear instructions and relentless fact-checking. I have personally started using AI to stress-test board presentations and explore counterarguments. If you are leading any team at Jazz, this ten-minute short will reframe how you spend your working week. Give it a listen on your drive or morning walk.
        """
    },
    {
        "filename": "telecom_prompt_short.mp3",
        "voice": "en-US-GuyNeural",
        "text": """
        This is Tempo Shorts: Prompt Engineering for Telecom Operators, curated by the Jazz Technology Center of Excellence.
        
        The difference between a frustrating AI response and high-leverage business intelligence comes down to three prompt elements: Role, Grounded Context, and Structured Delimiters. When asking an LLM to analyze ARPU trends or network latency logs, never ask open-ended questions without boundaries. Explicitly state: 'Act as a Senior Telecom Financial Analyst. Rely solely on the provided tables. If an answer cannot be determined from this data, state so explicitly.'
        
        By constraining the context window and specifying the exact output JSON or markdown structure, you eliminate hallucinations and produce dependable executive artifacts in seconds.
        """
    },
    {
        "filename": "leader_voice_tariq.mp3",
        "voice": "en-US-GuyNeural",
        "text": """
        Tariq Malik here, CIO at Jazz. My pick for the engineering and commercial teams is Prompt Engineering for Telecom. Too many people think prompt engineering is magic; it is simply precision thinking. If your instructions are ambiguous, the neural network will hallucinate. Ten minutes with this guide will save your team dozens of wasted hours every sprint. Tune in and try it on Monday.
        """
    },
    {
        "filename": "leading_transformation.mp3",
        "voice": "en-US-AriaNeural",
        "text": """
        Welcome to Lead the Change on Tempo by JazzWorld. Amy Edmondson's Leading Transformation in Ambiguity, selected by Sanam Sheikh, Chief People Officer.
        
        Transformation does not fail because of technology; it fails when people fear looking foolish. In a legacy telecommunications firm transitioning into a digital tech company, every employee is asked to unlearn comfortable habits. As a leader, your single most crucial lever is psychological safety. Frame every new product sprint not as an execution exam, but as a deliberate learning experiment. When someone discovers an intelligent failure early, celebrate the insight rather than reprimanding the deviation.
        """
    },
    {
        "filename": "leader_voice_sanam.mp3",
        "voice": "en-US-JennyNeural",
        "text": """
        Hello, Sanam Sheikh here. Culture eats strategy for breakfast, especially when we are pushing the boundaries of digital healthcare, fintech, and enterprise cloud. I chose Amy Edmondson's work because psychological safety is what allows our people to speak up, innovate, and challenge outdated norms. Listen to this during your workout, and ask yourself: what is one question your team is currently afraid to ask?
        """
    },
    {
        "filename": "telco_to_techco.mp3",
        "voice": "en-US-AriaNeural",
        "text": """
        Tempo: Digital Ecosystem and Customer. The Platform Playbook: From Telco to TechCo, recommended by Ayesha Khan, Chief Digital Officer.
        
        Traditional telecoms sell commodity pipes: gigabytes and voice minutes. TechCos orchestrate multi-sided digital platforms. When JazzWorld connects millions of citizens to fintech wallets, streaming entertainment, and cloud enterprise services, our business model shifts from capital expenditure to network effects. In this track, explore how APIs become customer touchpoints, and why reducing friction in user onboarding is the primary driver of digital retention.
        """
    },
    {
        "filename": "leader_voice_ayesha.mp3",
        "voice": "en-US-AriaNeural",
        "text": """
        Ayesha Khan here, CDO at Jazz. If you work anywhere near our digital apps or customer experience, you must understand ecosystem orchestration. We are no longer just connecting calls; we are powering Pakistan's digital lifestyle. This short track breaks down platform mechanics in plain English. I listen to it every quarter to keep our product roadmaps sharp.
        """
    },
    {
        "filename": "atomic_habits_audio.mp3",
        "voice": "en-US-ChristopherNeural",
        "text": """
        Tempo: Me at My Best. Atomic Habits: Micro-Learning on the Commute, by James Clear, recommended by Ali Naseer, Chief Corporate Affairs Officer.
        
        You do not rise to the level of your goals; you fall to the level of your systems. Most professionals believe they lack time for continuous education. Yet the average corporate commute is 45 minutes each way. By habit stacking—linking the act of getting into your car or stepping onto the treadmill with pressing play on Tempo—you effortlessly accumulate 40 to 50 hours of world-class learning every year. Tiny changes compound into extraordinary competitive advantages.
        """
    },
    {
        "filename": "leader_voice_ali.mp3",
        "voice": "en-US-ChristopherNeural",
        "text": """
        Greetings, Ali Naseer here. We all have busy calendars, back-to-back reviews, and regulatory deadlines. But dead time is real: commutes, flights, and walks. James Clear's Atomic Habits gave me the framework to protect my personal growth without cutting into family or work time. Every leader and aspiring manager at Jazz should make screen-free learning their daily ritual.
        """
    },
    {
        "filename": "responsible_ai_ethics.mp3",
        "voice": "en-GB-RyanNeural",
        "text": """
        Tempo AI Fluency: Responsible AI and Ethics in Emerging Markets. A special executive briefing from the Jazz Governance Taskforce.
        
        As automated algorithms score creditworthiness, optimize cell towers, and power customer support avatars, our corporate ethical charter must lead the industry. We must actively inspect datasets for demographic and linguistic bias, safeguard personal citizen data, and maintain clear explainability in all automated workflows. Innovation without trust is a liability; innovation with integrity is our ultimate moat.
        """
    }
,
    {
        "filename": "ai_agents_short.mp3",
        "voice": "en-US-AndrewNeural",
        "text": """
        Welcome to Tempo by JazzWorld. This is a Tempo Short on Autonomous AI Agents in Telecom, from Jazz Enterprise Architecture.

        A chatbot answers questions. An agent gets work done. An AI agent is given a goal, a set of tools, and permission to act: it can read a network alarm, check the change calendar, open a ticket, and draft the customer notice, all before an engineer has finished their coffee.

        In a telecom operator, the first wins come from narrow, high-volume workflows. Think fault triage in the network operations centre, SIM and number-porting requests, or reconciling partner invoices. Each has clear inputs, clear rules, and a measurable outcome.

        Three guardrails keep agents safe. One: least privilege. Give an agent only the tools and data it needs for one job. Two: a human checkpoint before any irreversible action, such as a refund, a configuration push, or a customer message. Three: full traceability. Every step the agent takes should be logged so it can be audited and improved.

        Measure agents like you would measure a new team member: accuracy, time saved, and escalation rate. Start with one workflow, prove the value, then scale.

        Try Monday: list the three most repetitive tasks in your team's week, and pick the one with the clearest rules as your first agent candidate. Press play. Level up.
        """
    },
    {
        "filename": "cloud_native_short.mp3",
        "voice": "en-GB-RyanNeural",
        "text": """
        This is Tempo Shorts: Telco Cloud Native Transformation, from Jazz Enterprise Cloud Architecture.

        For decades, telecom networks ran on dedicated hardware. Every new service meant new boxes, long procurement cycles and months of integration. Cloud native changes the unit of change from a box to a piece of software.

        Cloud native rests on four ideas. Containers package each network function so it runs the same way everywhere. Microservices split large systems into small services that teams can release independently. Automation, through continuous delivery pipelines, replaces manual change windows. And observability gives engineers real-time insight into how every service behaves.

        The business outcome is speed and resilience. A new tariff, a fraud rule, or a 5G network slice can move from idea to production in days, not quarters. When something fails, it fails small and recovers automatically.

        But cloud native is as much about people as technology. Teams own their services end to end, from code to customer impact. That requires new skills, blameless post-incident reviews, and leaders who reward learning.

        Try Monday: ask your team how long a small change takes to reach production today, and what the single biggest delay is. That number is your transformation baseline.
        """
    },
    {
        "filename": "customer_journeys_short.mp3",
        "voice": "en-US-AvaNeural",
        "text": """
        Welcome to Tempo by JazzWorld. This is a Tempo Short on Customer Obsession: Designing Journeys That Retain, from the Jazz Customer Experience Office.

        Customers rarely leave because of one bad moment. They leave because of a pattern of small frictions: a confusing bill, a recharge that fails, a support call that starts from zero every time.

        Journey thinking means looking at the experience the way the customer lives it, end to end, rather than department by department. Map the moments that matter: joining, paying, getting help, and upgrading. For each moment, ask three questions. What is the customer trying to achieve? Where do they hesitate or drop off? And what does it cost us when they do?

        Then design for effort, not just satisfaction. The strongest predictor of loyalty is how easy it was to get something done. Remove a step, pre-fill a form, or resolve the issue on first contact, and retention follows.

        Finally, close the loop. Share real customer verbatims with your team every week, and make one change based on what you hear.

        Try Monday: pick one journey your team owns, walk through it yourself as a customer on your own phone, and write down every moment of friction you feel.
        """
    },
    {
        "filename": "energy_not_time_short.mp3",
        "voice": "en-US-JennyNeural",
        "text": """
        This is Tempo: Me at My Best. Energy, Not Time: Managing Yourself for Peak Performance, from Jazz People and Organization.

        Time is fixed. Every one of us has the same twenty-four hours. Energy is different. It can be expanded, renewed and spent wisely, and it is what determines the quality of the hours we work.

        Think of energy in four dimensions. Physical energy comes from sleep, movement and nutrition. Emotional energy comes from how we feel, and from relationships that lift us rather than drain us. Mental energy is our ability to focus, which suffers every time we switch between messages and meetings. And purpose gives us energy when our work connects to something we care about.

        High performers work in sprints, not marathons. Ninety minutes of deep focus followed by a real break beats a full day of fragmented busyness. Protect your best hours for your most important work, and schedule recovery as seriously as you schedule meetings.

        Your commute and your workout can be renewal time, too. That is exactly why Tempo is screen-free.

        Try Monday: block one ninety-minute focus session in your calendar, switch off notifications, and notice how much more you get done.
        """
    }
]

async def generate_all(only=None):
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    items = [i for i in AUDIO_SCRIPTS if not only or i["filename"] in only]
    print(f"Generating {len(items)} audio files into {OUTPUT_DIR}...")
    for item in items:
        target_path = os.path.join(OUTPUT_DIR, item["filename"])
        print(f"Synthesizing {item['filename']} with voice {item['voice']}...")
        try:
            communicate = edge_tts.Communicate(item["text"].strip(), item["voice"])
            await communicate.save(target_path)
            print(f"[OK] Saved {item['filename']} ({os.path.getsize(target_path)} bytes)")
        except Exception as e:
            print(f"[FAIL] Failed {item['filename']}: {e}")

if __name__ == "__main__":
    import sys
    # Optionally pass filenames to regenerate only those, e.g. python generate_audio.py ai_agents_short.mp3
    asyncio.run(generate_all(set(sys.argv[1:]) or None))
