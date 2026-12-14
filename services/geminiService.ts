export const analyzeIndexingError = async (errorMsg: string, url: string): Promise<string> => {
  try {
    const response = await fetch('/api/analyze-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ errorMsg, url }),
    });

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      return data?.error || 'AI analysis is currently unavailable.';
    }

    return data?.analysis || 'No analysis returned.';
  } catch (error) {
    console.error('Analysis Error:', error);
    return 'AI analysis currently unavailable. Please check your network connection.';
  }
};
