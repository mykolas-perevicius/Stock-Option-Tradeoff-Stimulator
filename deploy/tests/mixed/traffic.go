// Offline guest only. Targets loopback with local SNI names and self-issued TLS.
package main

import (
	"crypto/tls"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

func main() {
	var wg sync.WaitGroup
	var mu sync.Mutex
	var samples []int
	var failures int
	var counts [8]int
	start := time.Now()
	for i, site := range []string{"sim", "sim", "sim", "eq", "hll", "estate", "digits", "dialog"} {
		wg.Add(1)
		go func(i int, site string) {
			defer wg.Done()
			name := site + ".localhost"
			client := http.Client{Timeout: 30 * time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true, ServerName: name}}}
			path := "/"
			code := 200
			match := "<"
			if i == 1 {
				path = "/api/prices/health"
				match = "healthy"
			}
			if i == 2 {
				path = "/api/ai-interpret"
				match = "Method not allowed"
				code = 405
			}
			for {
				req, _ := http.NewRequest("GET", "https://127.0.0.1"+path, nil)
				req.Host = name
				t := time.Now()
				r, err := client.Do(req)
				ok := false
				if err == nil {
					b, e := io.ReadAll(r.Body)
					r.Body.Close()
					ok = e == nil && r.StatusCode == code && strings.Contains(string(b), match)
				}
				us := int(time.Since(t).Microseconds())
				mu.Lock()
				if ok {
					samples = append(samples, us)
					counts[i]++
				} else {
					failures++
					if failures <= 5 {
						fmt.Println(name, path, err)
					}
				}
				mu.Unlock()
				if _, err := os.Stat("/finished"); err == nil || time.Since(start) > 180*time.Second {
					break
				}
			}
		}(i, site)
	}
	wg.Wait()
	seconds := time.Since(start).Seconds()
	sort.Ints(samples)
	n := len(samples)
	fmt.Println(counts)
	if n > 0 {
		fmt.Printf("requests=%d errors=%d seconds=%.3f ok/s=%.2f median_us=%d p95_us=%d\n", n+failures, failures, seconds, float64(n)/seconds, samples[n/2], samples[(95*n-1)/100])
	}
}
