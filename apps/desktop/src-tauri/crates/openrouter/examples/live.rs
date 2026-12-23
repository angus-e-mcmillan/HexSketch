//! A real call to OpenRouter, for checking the client against the service
//! itself rather than a stand-in.
//!
//! Not a test: it needs an account and it costs a fraction of a cent, so it is
//! run by hand.
//!
//!     OPENROUTER_API_KEY=sk-or-… cargo run --example live -- [model]

use hexsketch_openrouter::{Cancel, Client, Event, Message, Tool};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let key = std::env::var("OPENROUTER_API_KEY").map_err(|_| "set OPENROUTER_API_KEY")?;
    let model = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "google/gemini-3.1-flash-lite".into());
    let client = Client::new()?;

    let models = client.tool_models().await?;
    println!("{} models can use tools", models.len());
    let wanted = models.iter().find(|m| m.id == model);
    println!(
        "{model}: {}",
        wanted.map_or("not in the list".into(), |m| format!(
            "{} (${:.2}/M in)",
            m.name, m.prompt_price
        ))
    );
    println!(
        "suggested: {:?}",
        hexsketch_openrouter::suggested(&models)
            .iter()
            .map(|m| &m.id)
            .collect::<Vec<_>>()
    );

    // A tool the model should reach for, shaped like HexSketch's own.
    let tools = vec![Tool {
        name: "show_in_sketcher".into(),
        description: "Draw a structure in the user's editor. Give it as SMILES.".into(),
        parameters: serde_json::json!({
            "type": "object",
            "properties": { "structure": { "type": "string", "description": "SMILES" } },
            "required": ["structure"],
        }),
    }];
    let messages = vec![
        Message::system("You draw chemistry. When asked for a structure, call show_in_sketcher."),
        Message::user("Draw ethanol."),
    ];

    let mut cost = 0.0;
    let reply = client
        .complete(&key, &model, &messages, &tools, &Cancel::new(), |e| match e {
            Event::Text(t) => println!("  …{}", t.lines().last().unwrap_or("")),
            Event::Cost(usd) => cost = usd,
        })
        .await?;
    match &reply {
        Message::Assistant { content, tool_calls } => {
            println!("said: {content:?}");
            for call in tool_calls {
                println!("called {}({})", call.function.name, call.function.arguments);
            }
        }
        other => println!("unexpected: {other:?}"),
    }
    println!("cost: ${cost:.5}");
    Ok(())
}
