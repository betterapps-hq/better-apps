mod document;
mod presence;
mod room;
mod storage;
#[cfg(test)]
mod tests;
mod validate;
mod wire;

fn main() {
    // Keep the document queue and database reactor responsive during socket fan-out.
    let documents = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .thread_name("documents")
        .enable_all()
        .build()
        .unwrap();
    let sockets = tokio::runtime::Builder::new_multi_thread()
        .thread_name("sockets")
        .event_interval(17)
        .enable_all()
        .build()
        .unwrap();
    if let Err(error) = sockets.block_on(room::serve(documents.handle().clone())) {
        eprintln!("Collaboration stopped: {error}");
        std::process::exit(1);
    }
}
