import User from "../models/User.model.js";
import { generateJSONContent } from "../utils/aiService.js";

export const startInterview = async (req, res) => {
    try {
        const user = await User.findById(req.user._id);
        
        if (!user.resumeText) {
            return res.status(400).json({ message: "Please upload and analyze your resume first to start a mock interview." });
        }

        // Check for 1-week limit
        if (user.lastMockInterviewAt) {
            const oneWeekAgo = new Date();
            oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
            if (user.lastMockInterviewAt > oneWeekAgo) {
                const nextAvailableDate = new Date(user.lastMockInterviewAt);
                nextAvailableDate.setDate(nextAvailableDate.getDate() + 7);
                return res.status(403).json({ 
                    message: `You can only take one mock interview per week. Your next session will be available after ${nextAvailableDate.toLocaleDateString()}.` 
                });
            }
        }

        // Generate questions
        const prompt = `
        You are an elite technical interviewer. Based on the following resume text, generate 5 challenging and realistic interview questions.
        The questions should cover technical skills, projects, and experience mentioned in the resume.
        
        Resume Content:
        ${user.resumeText}
        
        Response MUST be a JSON array of strings, like this:
        ["Question 1", "Question 2", "Question 3", "Question 4", "Question 5"]
        Return ONLY the JSON array.
        `;

        const questions = await generateJSONContent(prompt, "You are an elite technical interviewer.");

        // Update last interview date
        user.lastMockInterviewAt = new Date();
        await user.save();

        res.status(200).json({ questions });
    } catch (error) {
        console.error("Error starting mock interview:", error);
        res.status(500).json({ message: "Failed to initialize mock interview session." });
    }
};

export const getInterviewFeedback = async (req, res) => {
    try {
        const { questions, answers, bodyLanguageMetrics } = req.body;
        
        if (!questions || !answers || questions.length !== answers.length) {
            return res.status(400).json({ message: "Invalid interview data provided." });
        }

        const hasBodyLanguage =
            bodyLanguageMetrics &&
            typeof bodyLanguageMetrics.eyeContactPercent === "number";

        const bodyLanguageSection = hasBodyLanguage
            ? `
        Client-Side Body Language Metrics (processed locally via MediaPipe, video never uploaded):
        - Eye contact toward camera: ${bodyLanguageMetrics.eyeContactPercent}%
        - Face centered in frame: ${bodyLanguageMetrics.faceCenteredPercent}%
        - Face visible in frame: ${bodyLanguageMetrics.faceVisiblePercent}%
        - Natural smile / warm expression: ${bodyLanguageMetrics.smilePercent}%
        - Look-away transitions: ${bodyLanguageMetrics.lookAwayCount}
        - Samples analyzed: ${bodyLanguageMetrics.samplesAnalyzed}

        Include a brief, supportive "bodyLanguageFeedback" object in your response with practical non-verbal coaching tips (avoid harsh penalties for natural eye movement).
        `
            : "";

        const bodyLanguageJsonHint = hasBodyLanguage
            ? `,
            "bodyLanguageFeedback": {
                "summary": "...",
                "tips": ["...", "..."]
            }`
            : "";

        const prompt = `
        You are an expert technical interviewer. Evaluate the following mock interview responses.
        For each question and answer pair, provide brief feedback and a score (1-10).
        Finally, provide an overall summary and areas for improvement.

        Interview Data:
        ${questions.map((q, i) => `Q: ${q}\nA: ${answers[i]}`).join('\n\n')}
        ${bodyLanguageSection}
        Response MUST be a JSON object with this structure:
        {
            "feedbacks": [
                { "question": "...", "feedback": "...", "score": 8 },
                ...
            ],
            "overallScore": 8.5,
            "summary": "...",
            "improvements": ["...", "..."]${bodyLanguageJsonHint}
        }
        Return ONLY the JSON object.
        `;

        const feedback = await generateJSONContent(prompt, "You are an expert technical interviewer evaluating a mock session.");
        if (hasBodyLanguage) {
            feedback.bodyLanguageMetrics = bodyLanguageMetrics;
        }
        res.status(200).json(feedback);
    } catch (error) {
        console.error("Error generating interview feedback:", error);
        res.status(500).json({ message: "Failed to generate interview feedback." });
    }
};

export const getFollowUpQuestion = async (req, res) => {
    try {
        const { previousQuestion, previousAnswer, nextPlannedQuestion, history = [] } = req.body;

        if (!previousQuestion || !nextPlannedQuestion) {
            return res.status(400).json({ message: "previousQuestion and nextPlannedQuestion are required." });
        }

        const trimmedAnswer = (previousAnswer || "").trim();
        if (trimmedAnswer.length < 20) {
            return res.status(200).json({
                question: nextPlannedQuestion,
                isFollowUp: false,
            });
        }

        const historyContext = Array.isArray(history) && history.length > 0
            ? history.map((item, i) => `Q${i + 1}: ${item.question}\nA${i + 1}: ${item.answer}`).join("\n\n")
            : "";

        const prompt = `
        You are an elite technical interviewer conducting a live, conversational interview.
        Based on the candidate's latest answer, generate ONE sharp, realistic follow-up question that probes deeper into a technology, architecture choice, trade-off, or vague claim they just mentioned.
        If their answer gives nothing specific to probe, smoothly use the planned next question instead.

        ${historyContext ? `Previous Conversation:\n${historyContext}\n\n` : ""}
        Latest Question: ${previousQuestion}
        Candidate's Answer: ${trimmedAnswer}

        Planned Next Question (fallback): ${nextPlannedQuestion}

        Keep the question concise (1-2 sentences) so it sounds natural when spoken aloud.

        Response MUST be a JSON object:
        {
            "question": "...",
            "isFollowUp": true
        }
        Return ONLY the JSON object.
        `;

        const result = await generateJSONContent(
            prompt,
            "You are an elite technical interviewer asking adaptive follow-up questions."
        );

        if (!result || typeof result.question !== "string" || !result.question.trim()) {
            return res.status(200).json({
                question: nextPlannedQuestion,
                isFollowUp: false,
            });
        }

        res.status(200).json({
            question: result.question.trim(),
            isFollowUp: Boolean(result.isFollowUp),
        });
    } catch (error) {
        console.warn("Adaptive follow-up generation failed, using planned question:", error.message);
        res.status(200).json({
            question: req.body.nextPlannedQuestion,
            isFollowUp: false,
        });
    }
};
